from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.engines.configuration_engine import compare_snapshots, create_snapshot
from app.models.configuration import ConfigurationComparison, ConfigurationDiff, ConfigurationSnapshot
from app.models.identity import InternalUser
from app.permissions.dependencies import require_permission
from app.permissions.isolation import assert_system_access

router = APIRouter(prefix="/api/v1", tags=["configuration-audit"])


class SnapshotComponentInput(BaseModel):
    component_key: str = Field(min_length=1, max_length=255)
    component_type: str = Field(min_length=1, max_length=64)
    component_name: str = Field(min_length=1, max_length=255)
    parent_component: str | None = None
    properties: dict[str, Any] = Field(default_factory=dict)
    source_modified_at: str | None = None


class SnapshotCreateRequest(BaseModel):
    system_id: uuid.UUID
    snapshot_type: str = Field(default="manual", pattern="^(initial_baseline|full|incremental|scheduled|manual|event_triggered)$")
    completeness: str = Field(default="complete", pattern="^(complete|partial|failed)$")
    included_categories: list[str] = Field(default_factory=list)
    failed_categories: list[str] = Field(default_factory=list)
    source_version: str | None = None
    components: list[SnapshotComponentInput] = Field(default_factory=list)


class CompareRequest(BaseModel):
    system_id: uuid.UUID
    from_snapshot_id: uuid.UUID
    to_snapshot_id: uuid.UUID
    actor_name: str | None = None
    attribution_status: str = Field(default="unknown", pattern="^(confirmed|source_reported|correlated|unknown)$")


@router.get("/snapshots/{system_id}")
def list_snapshots(
    system_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    assert_system_access(db, user, system_id)
    rows = db.scalars(
        select(ConfigurationSnapshot)
        .where(ConfigurationSnapshot.system_id == system_id)
        .order_by(ConfigurationSnapshot.created_at.desc())
    ).all()
    return [
        {
            "id": str(s.id),
            "snapshot_type": s.snapshot_type,
            "completeness": s.completeness,
            "component_count": s.component_count,
            "property_count": s.property_count,
            "created_at": s.created_at.isoformat(),
        }
        for s in rows
    ]


@router.post("/snapshots", status_code=status.HTTP_201_CREATED)
def post_snapshot(
    payload: SnapshotCreateRequest,
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, payload.system_id)
    snap = create_snapshot(
        db,
        system=system,
        snapshot_type=payload.snapshot_type,
        completeness=payload.completeness,
        included_categories=payload.included_categories,
        failed_categories=payload.failed_categories,
        source_version=payload.source_version,
        components=[c.model_dump() for c in payload.components],
    )
    return {
        "id": str(snap.id),
        "completeness": snap.completeness,
        "component_count": snap.component_count,
        "property_count": snap.property_count,
        "integrity_hash": snap.integrity_hash,
    }


@router.post("/comparisons", status_code=status.HTTP_201_CREATED)
def post_comparison(
    payload: CompareRequest,
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, payload.system_id)
    from_snap = db.get(ConfigurationSnapshot, payload.from_snapshot_id)
    to_snap = db.get(ConfigurationSnapshot, payload.to_snapshot_id)
    if not from_snap or not to_snap or from_snap.system_id != system.id or to_snap.system_id != system.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Snapshot not found for system")

    comp = compare_snapshots(
        db,
        system=system,
        from_snapshot=from_snap,
        to_snapshot=to_snap,
        actor_name=payload.actor_name,
        attribution_status=payload.attribution_status,
    )
    diffs = db.scalars(select(ConfigurationDiff).where(ConfigurationDiff.comparison_id == comp.id)).all()
    return {
        "comparison_id": str(comp.id),
        "change_operation_id": comp.change_operation_id,
        "diff_count": comp.diff_count,
        "diffs": [
            {
                "component_key": d.component_key,
                "diff_type": d.diff_type,
                "property_name": d.property_name,
                "old_value": d.old_value,
                "new_value": d.new_value,
                "attribution_status": d.attribution_status,
            }
            for d in diffs
        ],
    }
