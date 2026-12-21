from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.engines.event_engine import create_signed_checkpoint, ingest_events, verify_system_integrity
from app.models.events import AuditEvent, CollectionCheckpoint, MonitoringCoverage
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


@router.get("/events", response_model=list[AuditEventOut])
def query_events(
    system_id: uuid.UUID | None = None,
    client_id: uuid.UUID | None = None,
    event_category: str | None = None,
    change_operation_id: str | None = None,
    q: str | None = None,
    offset: int = Query(default=0, ge=0),
    limit: int | None = Query(default=None, ge=0),
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> list[AuditEventOut]:
    stmt = select(AuditEvent)
    if system_id:
        assert_system_access(db, user, system_id)
        stmt = stmt.where(AuditEvent.system_id == system_id)
    elif not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        stmt = stmt.where(AuditEvent.engagement_id.in_(eng_ids))
    if client_id:
        assert_client_access(db, user, client_id)
        stmt = stmt.where(AuditEvent.client_id == client_id)
    if event_category:
        stmt = stmt.where(AuditEvent.event_category == event_category)
    if change_operation_id:
        stmt = stmt.where(AuditEvent.change_operation_id == change_operation_id)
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
