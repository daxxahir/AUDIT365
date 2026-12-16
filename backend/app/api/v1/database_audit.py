from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.connectors.mariadb import MariaDBConnector  # noqa: F401
from app.database.session import get_db
from app.engines.configuration_engine import create_snapshot
from app.engines.event_engine import ingest_events
from app.models.events import CollectionCheckpoint, CollectionError
from app.models.identity import InternalUser
from app.permissions.dependencies import require_permission
from app.permissions.isolation import assert_system_access
from app.schemas.events import EventIngestItem

router = APIRouter(prefix="/api/v1", tags=["database-audit"])


class SchemaTableInput(BaseModel):
    table_name: str
    engine: str | None = None
    columns: list[dict[str, Any]] = Field(default_factory=list)
    indexes: list[dict[str, Any]] = Field(default_factory=list)
    constraints: list[dict[str, Any]] = Field(default_factory=list)


class DatabaseSchemaSnapshotRequest(BaseModel):
    system_id: uuid.UUID
    database_name: str
    database_version: str | None = None
    tables: list[SchemaTableInput] = Field(default_factory=list)


class DatabaseEventInput(BaseModel):
    operation: Literal["INSERT", "UPDATE", "DELETE", "SELECT", "CREATE_TABLE", "ALTER_TABLE", "DROP_TABLE", "GRANT", "REVOKE", "USER_CHANGE"]
    table_name: str | None = None
    database_name: str | None = None
    actor_id: str | None = None
    source_ip: str | None = None
    audit_method: Literal["native_audit", "binlog_cdc", "query_audit_log", "controlled_trigger"] = "binlog_cdc"
    old_row: dict[str, Any] | None = None
    new_row: dict[str, Any] | None = None
    sql_summary: str | None = None
    binlog_file: str | None = None
    binlog_pos: int | None = None
    gtid: str | None = None
    source_event_id: str | None = None
    occurred_at: datetime | None = None


class DatabaseEventBatchRequest(BaseModel):
    system_id: uuid.UUID
    connector_id: uuid.UUID | None = None
    purged_log_detected: bool = False
    events: list[DatabaseEventInput] = Field(default_factory=list)


@router.post("/database-schema/snapshots", status_code=status.HTTP_201_CREATED)
def record_database_schema_snapshot(
    payload: DatabaseSchemaSnapshotRequest,
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, payload.system_id)
    components = [
        {
            "component_key": f"table:{payload.database_name}.{t.table_name}",
            "component_type": "database_table",
            "component_name": t.table_name,
            "parent_component": payload.database_name,
            "properties": {
                "engine": t.engine,
                "columns": t.columns,
                "indexes": t.indexes,
                "constraints": t.constraints,
            },
        }
        for t in payload.tables
    ]
    snap = create_snapshot(
        db,
        system=system,
        snapshot_type="manual",
        completeness="complete",
        included_categories=["database_schema"],
        failed_categories=[],
        source_version=payload.database_version,
        components=components,
    )
    return {"snapshot_id": str(snap.id), "table_count": snap.component_count, "integrity_hash": snap.integrity_hash}


@router.post("/database-events", status_code=status.HTTP_202_ACCEPTED)
def ingest_database_events(
    payload: DatabaseEventBatchRequest,
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, payload.system_id)
    if payload.purged_log_detected:
        db.add(
            CollectionError(
                system_id=system.id,
                connector_id=payload.connector_id,
                error_code="BINLOG_PURGED_GAP",
                error_message="Binary log purged before checkpoint could be read; collection gap recorded.",
                recoverable=False,
            )
        )
        db.commit()

    event_items: list[EventIngestItem] = []
    last_binlog = None
    for ev in payload.events:
        is_ddl = ev.operation in ("CREATE_TABLE", "ALTER_TABLE", "DROP_TABLE", "GRANT", "REVOKE", "USER_CHANGE")
        limitation = None
        if ev.audit_method == "query_audit_log" and ev.old_row is None and ev.new_row is None and not is_ddl:
            limitation = "Before/after row values unavailable from query_audit_log"
        meta: dict[str, Any] = {
            "database_name": ev.database_name,
            "audit_method": ev.audit_method,
            "ddl": is_ddl,
            "sql_summary": ev.sql_summary,
        }
        if limitation:
            meta["values_limitation"] = limitation
        if ev.binlog_file:
            meta["binlog_file"] = ev.binlog_file
            meta["binlog_pos"] = ev.binlog_pos
            meta["gtid"] = ev.gtid
            last_binlog = ev

        event_items.append(
            EventIngestItem(
                event_type=f"db.{ev.operation.lower()}",
                event_category="Database Activity",
                event_source=f"mariadb_{ev.audit_method}",
                actor_id=ev.actor_id,
                actor_type="known" if ev.actor_id else "unknown",
                source_ip=ev.source_ip,
                component_type="database_table",
                component_name=ev.table_name,
                old_value=ev.old_row,
                new_value=ev.new_row,
                detection_method=ev.audit_method,
                source_event_id=ev.source_event_id,
                occurred_at=ev.occurred_at,
                metadata=meta,
            )
        )

    accepted, duplicates, ids = ingest_events(db, system=system, connector_id=payload.connector_id, items=event_items) if event_items else (0, 0, [])

    if last_binlog and accepted > 0:
        cp = db.scalar(
            select(CollectionCheckpoint).where(
                CollectionCheckpoint.system_id == system.id,
                CollectionCheckpoint.connector_id == payload.connector_id,
                CollectionCheckpoint.checkpoint_type == "binlog",
            )
        )
        if not cp:
            cp = CollectionCheckpoint(
                system_id=system.id,
                connector_id=payload.connector_id,
                checkpoint_type="binlog",
            )
            db.add(cp)
        cp.binlog_file = last_binlog.binlog_file
        cp.binlog_pos = last_binlog.binlog_pos
        cp.gtid = last_binlog.gtid
        cp.updated_at = datetime.now(timezone.utc)
        db.commit()

    return {
        "accepted": accepted,
        "duplicates": duplicates,
        "event_ids": [str(i) for i in ids],
        "gap_recorded": payload.purged_log_detected,
    }
