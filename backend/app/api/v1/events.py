from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import case, func, or_, select, text
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.engines.event_engine import create_signed_checkpoint, ingest_events, verify_system_integrity
from app.models.events import AuditEvent, CollectionCheckpoint, MonitoringCoverage
from app.models.audit_management import Alert
from app.models.identity import InternalUser
from app.permissions.dependencies import require_permission
from app.permissions.isolation import assert_client_access, assert_system_access, get_assigned_engagement_ids, is_global_org_role
from app.schemas.events import (
    AuditEventOut,
    BatchIngestRequest,
    BatchIngestResponse,
    CheckpointUpsertRequest,
    CoverageUpsertRequest,
)

router = APIRouter(prefix="/api/v1", tags=["events-integrity"])


@router.post("/events/ingest", response_model=BatchIngestResponse, status_code=status.HTTP_202_ACCEPTED)
def ingest_event_batch(
    payload: BatchIngestRequest,
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> BatchIngestResponse:
    system = assert_system_access(db, user, payload.system_id)
    accepted, duplicates, ids = ingest_events(
        db,
        system=system,
        connector_id=payload.connector_id,
        items=payload.events,
    )
    return BatchIngestResponse(accepted=accepted, duplicates=duplicates, event_ids=ids)


def _scoped_event_stmt(
    db: Session,
    user: InternalUser,
    *,
    system_id: uuid.UUID | None = None,
    client_id: uuid.UUID | None = None,
):
    stmt = select(AuditEvent)
    if system_id:
        assert_system_access(db, user, system_id)
        stmt = stmt.where(AuditEvent.system_id == system_id)
    elif not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return None
        stmt = stmt.where(AuditEvent.engagement_id.in_(eng_ids))
    if client_id:
        assert_client_access(db, user, client_id)
        stmt = stmt.where(AuditEvent.client_id == client_id)
    return stmt


@router.get("/events/dashboard-summary")
def get_dashboard_summary(
    client_id: uuid.UUID | None = None,
    system_id: uuid.UUID | None = None,
    hours: int | None = Query(default=720, ge=0, le=87600),
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> dict:
    base_stmt = _scoped_event_stmt(db, user, system_id=system_id, client_id=client_id)
    if base_stmt is None:
        return {
            "total_events": 0,
            "total_ingested": 0,
            "unique_actors": 0,
            "unique_fields": 0,
            "by_system": [],
            "by_category": [],
            "top_fields": [],
            "time_buckets": [],
            "recent_events": [],
        }

    total_ingested = int(db.scalar(select(func.count()).select_from(base_stmt.subquery())) or 0)

    now = datetime.now(timezone.utc)
    ts_col = func.coalesce(AuditEvent.occurred_at, AuditEvent.observed_at)
    scoped_stmt = base_stmt
    cutoff = (now - timedelta(hours=hours)) if hours else None
    if cutoff is not None:
        scoped_stmt = scoped_stmt.where(ts_col >= cutoff)

    scoped_sub = scoped_stmt.subquery()
    total_events = int(db.scalar(select(func.count()).select_from(scoped_sub)) or 0)
    unique_actors = int(
        db.scalar(
            select(func.count(func.distinct(func.coalesce(scoped_sub.c.actor_id, scoped_sub.c.actor_name))))
        )
        or 0
    )
    field_expr = func.coalesce(func.nullif(scoped_sub.c.field_name, ""), func.nullif(scoped_sub.c.property_name, ""))
    unique_fields = int(db.scalar(select(func.count(func.distinct(field_expr)))) or 0)

    by_system_rows = db.execute(
        select(scoped_sub.c.system_id, func.count().label("cnt"))
        .group_by(scoped_sub.c.system_id)
        .order_by(func.count().desc())
    ).all()
    by_category_rows = db.execute(
        select(scoped_sub.c.event_category, func.count().label("cnt"))
        .group_by(scoped_sub.c.event_category)
        .order_by(func.count().desc())
    ).all()
    top_field_rows = db.execute(
        select(field_expr.label("fld"), func.count().label("cnt"))
        .where(field_expr.is_not(None))
        .group_by(field_expr)
        .order_by(func.count().desc())
        .limit(5)
    ).all()

    # 8-bucket time series
    bucket_count = 8
    span_hours = hours or 720
    start_dt = now - timedelta(hours=span_hours)
    step_sec = (span_hours * 3600.0) / bucket_count
    buckets = [
        {
            "label": (
                (start_dt + timedelta(seconds=i * step_sec)).strftime("%H:%M")
                if span_hours <= 24
                else (start_dt + timedelta(seconds=i * step_sec)).strftime("%b %d")
            ),
            "events": 0,
            "alerts": 0,
        }
        for i in range(bucket_count)
    ]

    ev_ts_rows = db.scalars(
        select(func.coalesce(scoped_sub.c.occurred_at, scoped_sub.c.observed_at))
    ).all()
    for ts in ev_ts_rows:
        if ts is None:
            continue
        idx = min(bucket_count - 1, max(0, int((ts - start_dt).total_seconds() // step_sec)))
        buckets[idx]["events"] += 1

    alert_stmt = select(Alert.created_at).where(Alert.created_at >= start_dt)
    if system_id:
        alert_stmt = alert_stmt.where(Alert.system_id == system_id)
    if client_id:
        alert_stmt = alert_stmt.where(Alert.client_id == client_id)
    elif not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if eng_ids:
            alert_stmt = alert_stmt.where(Alert.engagement_id.in_(eng_ids))
        else:
            alert_stmt = None
    if alert_stmt is not None:
        for a_ts in db.scalars(alert_stmt).all():
            if a_ts is None:
                continue
            idx = min(bucket_count - 1, max(0, int((a_ts - start_dt).total_seconds() // step_sec)))
            buckets[idx]["alerts"] += 1

    recent_rows = db.scalars(
        scoped_stmt.order_by(ts_col.desc(), AuditEvent.sequence_no.desc()).limit(12)
    ).all()

    return {
        "total_events": total_events,
        "total_ingested": total_ingested,
        "unique_actors": unique_actors,
        "unique_fields": unique_fields,
        "by_system": [{"system_id": str(r[0]), "count": int(r[1])} for r in by_system_rows],
        "by_category": [{"event_category": str(r[0]), "count": int(r[1])} for r in by_category_rows],
        "top_fields": [{"field": str(r[0]), "count": int(r[1])} for r in top_field_rows],
        "time_buckets": buckets,
        "recent_events": [
            AuditEventOut(
                id=r.id,
                client_id=r.client_id,
                engagement_id=r.engagement_id,
                system_id=r.system_id,
                connector_id=r.connector_id,
                event_type=r.event_type,
                event_category=r.event_category,
                event_source=r.event_source,
                actor_id=r.actor_id,
                actor_name=r.actor_name,
                actor_type=r.actor_type,
                source_ip=r.source_ip,
                component_type=r.component_type,
                component_name=r.component_name,
                record_id=r.record_id,
                field_name=r.field_name,
                property_name=r.property_name,
                old_value=r.old_value,
                new_value=r.new_value,
                change_operation_id=r.change_operation_id,
                correlation_id=r.correlation_id,
                correlation_confidence=r.correlation_confidence,
                occurred_at=r.occurred_at,
                observed_at=r.observed_at,
                sequence_no=r.sequence_no,
                integrity_hash=r.integrity_hash,
                metadata=r.event_metadata or {},
            ).model_dump(mode="json")
            for r in recent_rows
        ],
    }


@router.get("/events", response_model=list[AuditEventOut])
def query_events(
    system_id: uuid.UUID | None = None,
    client_id: uuid.UUID | None = None,
    event_category: str | None = None,
    change_operation_id: str | None = None,
    field: str | None = None,
    since: datetime | None = None,
    after_sequence: int | None = None,
    q: str | None = None,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=0, ge=0),
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> list[AuditEventOut]:
    stmt = _scoped_event_stmt(db, user, system_id=system_id, client_id=client_id)
    if stmt is None:
        return []
    if event_category:
        stmt = stmt.where(AuditEvent.event_category == event_category)
    if change_operation_id:
        stmt = stmt.where(AuditEvent.change_operation_id == change_operation_id)
    if field and field.strip():
        f_val = field.strip()
        stmt = stmt.where(or_(AuditEvent.field_name == f_val, AuditEvent.property_name == f_val))
    if since is not None:
        stmt = stmt.where(func.coalesce(AuditEvent.occurred_at, AuditEvent.observed_at) >= since)
    if after_sequence is not None:
        stmt = stmt.where(AuditEvent.sequence_no > after_sequence)
    if q and q.strip():
        like_pat = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                AuditEvent.event_type.ilike(like_pat),
                AuditEvent.event_category.ilike(like_pat),
                AuditEvent.actor_name.ilike(like_pat),
                AuditEvent.actor_id.ilike(like_pat),
                AuditEvent.component_name.ilike(like_pat),
                AuditEvent.record_id.ilike(like_pat),
                AuditEvent.field_name.ilike(like_pat),
            )
        )

    ordered = stmt.order_by(
        func.coalesce(AuditEvent.occurred_at, AuditEvent.observed_at).desc(),
        AuditEvent.sequence_no.desc(),
    )
    if offset > 0:
        ordered = ordered.offset(offset)
    if limit is not None and limit > 0:
        ordered = ordered.limit(limit)
    rows = db.scalars(ordered).all()
    return [
        AuditEventOut(
            id=r.id,
            client_id=r.client_id,
            engagement_id=r.engagement_id,
            system_id=r.system_id,
            connector_id=r.connector_id,
            event_type=r.event_type,
            event_category=r.event_category,
            event_source=r.event_source,
            actor_id=r.actor_id,
            actor_name=r.actor_name,
            actor_type=r.actor_type,
            component_type=r.component_type,
            component_name=r.component_name,
            record_id=r.record_id,
            field_name=r.field_name,
            property_name=r.property_name,
            old_value=r.old_value,
            new_value=r.new_value,
            change_operation_id=r.change_operation_id,
            correlation_id=r.correlation_id,
            occurred_at=r.occurred_at,
            observed_at=r.observed_at,
            sequence_no=r.sequence_no,
            integrity_hash=r.integrity_hash,
            metadata=r.event_metadata,
        )
        for r in rows
    ]


@router.get("/integrity/verify/{system_id}")
def verify_integrity(
    system_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> dict:
    assert_system_access(db, user, system_id)
    return verify_system_integrity(db, system_id)


@router.post("/integrity/checkpoints/{system_id}", status_code=status.HTTP_201_CREATED)
def sign_checkpoint(
    system_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("settings.manage")),
    db: Session = Depends(get_db),
) -> dict:
    assert_system_access(db, user, system_id)
    try:
        cp = create_signed_checkpoint(db, system_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    return {
        "id": str(cp.id),
        "system_id": str(cp.system_id),
        "sequence_no": cp.sequence_no,
        "head_hash": cp.head_hash,
        "signature": cp.signature,
        "created_at": cp.created_at.isoformat(),
    }


@router.put("/checkpoints")
def upsert_checkpoint(
    payload: CheckpointUpsertRequest,
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict:
    assert_system_access(db, user, payload.system_id)
    cp = db.scalar(
        select(CollectionCheckpoint).where(
            CollectionCheckpoint.system_id == payload.system_id,
            CollectionCheckpoint.connector_id == payload.connector_id,
            CollectionCheckpoint.checkpoint_type == payload.checkpoint_type,
        )
    )
    if not cp:
        cp = CollectionCheckpoint(**payload.model_dump())
        db.add(cp)
    else:
        for k, v in payload.model_dump().items():
            setattr(cp, k, v)
        cp.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(cp)
    return {"id": str(cp.id), "checkpoint_type": cp.checkpoint_type, "cursor_value": cp.cursor_value}


@router.put("/coverage")
def upsert_coverage(
    payload: CoverageUpsertRequest,
    user: InternalUser = Depends(require_permission("systems.update")),
    db: Session = Depends(get_db),
) -> dict:
    system = assert_system_access(db, user, payload.system_id)
    row = db.execute(
        text(
            "SELECT id, capability_key, state FROM public.fn_upsert_monitoring_coverage("
            ":client_id, :engagement_id, :system_id, :capability_key, :state, "
            ":supported, :authorized, :configured, :active, :verified, :gap_reason)"
        ),
        {
            "client_id": system.client_id,
            "engagement_id": system.engagement_id,
            "system_id": payload.system_id,
            "capability_key": payload.capability_key,
            "state": payload.state,
            "supported": payload.supported,
            "authorized": payload.authorized,
            "configured": payload.configured,
            "active": payload.active,
            "verified": payload.verified,
            "gap_reason": payload.gap_reason,
        },
    ).one()
    db.commit()
    return {"id": str(row.id), "capability_key": row.capability_key, "state": row.state}


@router.get("/coverage/{system_id}")
def get_coverage(
    system_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> list[dict]:
    assert_system_access(db, user, system_id)
    rows = db.scalars(select(MonitoringCoverage).where(MonitoringCoverage.system_id == system_id)).all()
    return [
        {
            "capability_key": r.capability_key,
            "state": r.state,
            "supported": r.supported,
            "authorized": r.authorized,
            "configured": r.configured,
            "active": r.active,
            "verified": r.verified,
            "gap_reason": r.gap_reason,
        }
        for r in rows
    ]
