from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.engines.event_engine import ingest_events, redact_value
from app.models.identity import InternalUser
from app.permissions.dependencies import require_permission
from app.permissions.isolation import assert_system_access
from app.schemas.events import EventIngestItem

router = APIRouter(prefix="/api/v1", tags=["monitoring-engines"])


class ApplicationActivityEvent(BaseModel):
    action: Literal["create", "update", "delete", "submit", "cancel", "amend", "rename", "workflow_transition", "admin_action", "import_export"]
    component_type: str
    component_name: str
    record_id: str | None = None
    actor_id: str | None = None
    actor_name: str | None = None
    old_value: Any = None
    new_value: Any = None
    source_event_id: str | None = None
    occurred_at: datetime | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class ApiMonitoringEvent(BaseModel):
    endpoint: str
    http_method: str
    status_code: int
    latency_ms: float | None = None
    actor_id: str | None = None
    source_ip: str | None = None
    auth_failure: bool = False
    rate_limited: bool = False
    request_payload: dict[str, Any] = Field(default_factory=dict)
    source_event_id: str | None = None
    occurred_at: datetime | None = None


class AuthMonitoringEvent(BaseModel):
    auth_action: Literal[
        "login_success",
        "login_failure",
        "logout",
        "session_created",
        "session_expired",
        "session_revoked",
        "user_created",
        "account_disabled",
        "password_changed",
        "mfa_changed",
        "role_permission_changed",
        "privileged_access",
    ]
    actor_id: str | None = None
    source_ip: str | None = None
    session_id: str | None = None
    source_event_id: str | None = None
    occurred_at: datetime | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class RuntimeMonitoringEvent(BaseModel):
    runtime_type: Literal["function_invoked", "function_completed", "function_failed", "background_job", "scheduler", "api_method"]
    function_name: str
    duration_ms: float | None = None
    trace_id: str | None = None
    span_id: str | None = None
    exception_type: str | None = None
    source_event_id: str | None = None
    occurred_at: datetime | None = None


class FileMonitoringEvent(BaseModel):
    file_action: Literal["create", "modify", "delete", "rename", "permission_change", "integrity_check", "deployment", "package_change"]
    file_path: str
    file_hash: str | None = None
    actor_id: str | None = None
    source_event_id: str | None = None
    occurred_at: datetime | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class InfrastructureMonitoringEvent(BaseModel):
    infra_type: Literal["cpu", "memory", "disk", "service", "process", "network", "os_config", "security_event", "service_failure"]
    host_name: str
    component_name: str
    metrics: dict[str, Any] = Field(default_factory=dict)
    source_event_id: str | None = None
    occurred_at: datetime | None = None


def _ingest_list(db: Session, system_id: uuid.UUID, user: InternalUser, items: list[EventIngestItem]) -> dict[str, Any]:
    system = assert_system_access(db, user, system_id)
    accepted, duplicates, ids = ingest_events(db, system=system, connector_id=None, items=items)
    return {"accepted": accepted, "duplicates": duplicates, "event_ids": [str(i) for i in ids]}


@router.post("/application-monitoring/{system_id}/events", status_code=status.HTTP_202_ACCEPTED)
def ingest_app_events(
    system_id: uuid.UUID,
    events: list[ApplicationActivityEvent],
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    items = [
        EventIngestItem(
            event_type=f"app.{e.action}",
            event_category="Application Activity",
            event_source="application_activity_engine",
            actor_id=e.actor_id,
            actor_name=e.actor_name,
            actor_type="known" if (e.actor_id or e.actor_name) else "unknown",
            component_type=e.component_type,
            component_name=e.component_name,
            record_id=e.record_id,
            old_value=e.old_value,
            new_value=e.new_value,
            source_event_id=e.source_event_id,
            occurred_at=e.occurred_at,
            metadata=e.metadata,
        )
        for e in events
    ]
    return _ingest_list(db, system_id, user, items)


@router.post("/api-monitoring/{system_id}/events", status_code=status.HTTP_202_ACCEPTED)
def ingest_api_events(
    system_id: uuid.UUID,
    events: list[ApiMonitoringEvent],
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    items = [
        EventIngestItem(
            event_type="api.request",
            event_category="API and Integration",
            event_source="api_audit_engine",
            actor_id=e.actor_id,
            source_ip=e.source_ip,
            component_type="api_endpoint",
            component_name=f"{e.http_method.upper()} {e.endpoint}",
            source_event_id=e.source_event_id,
            occurred_at=e.occurred_at,
            metadata={
                "status_code": e.status_code,
                "latency_ms": e.latency_ms,
                "auth_failure": e.auth_failure,
                "rate_limited": e.rate_limited,
                "request_payload": redact_value(e.request_payload),
            },
        )
        for e in events
    ]
    return _ingest_list(db, system_id, user, items)


@router.post("/authentication-monitoring/{system_id}/events", status_code=status.HTTP_202_ACCEPTED)
def ingest_auth_events(
    system_id: uuid.UUID,
    events: list[AuthMonitoringEvent],
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    items = [
        EventIngestItem(
            event_type=f"auth.{e.auth_action}",
            event_category="Authentication and Access",
            event_source="authentication_engine",
            actor_id=e.actor_id,
            source_ip=e.source_ip,
            session_id=e.session_id,
            source_event_id=e.source_event_id,
            occurred_at=e.occurred_at,
            metadata=redact_value(e.metadata),
        )
        for e in events
    ]
    return _ingest_list(db, system_id, user, items)


@router.post("/runtime-monitoring/{system_id}/events", status_code=status.HTTP_202_ACCEPTED)
def ingest_runtime_events(
    system_id: uuid.UUID,
    events: list[RuntimeMonitoringEvent],
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    items = [
        EventIngestItem(
            event_type=f"runtime.{e.runtime_type}",
            event_category="Runtime and Function Execution",
            event_source="runtime_engine",
            component_type="function",
            component_name=e.function_name,
            correlation_id=e.trace_id,
            source_event_id=e.source_event_id,
            occurred_at=e.occurred_at,
            metadata={"duration_ms": e.duration_ms, "trace_id": e.trace_id, "span_id": e.span_id, "exception_type": e.exception_type},
        )
        for e in events
    ]
    return _ingest_list(db, system_id, user, items)


@router.post("/file-monitoring/{system_id}/events", status_code=status.HTTP_202_ACCEPTED)
def ingest_file_events(
    system_id: uuid.UUID,
    events: list[FileMonitoringEvent],
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    items = [
        EventIngestItem(
            event_type=f"file.{e.file_action}",
            event_category="File and Code Changes",
            event_source="file_integrity_engine",
            actor_id=e.actor_id,
            component_type="file",
            component_name=e.file_path,
            source_event_id=e.source_event_id,
            occurred_at=e.occurred_at,
            metadata={**e.metadata, "file_hash": e.file_hash},
        )
        for e in events
    ]
    return _ingest_list(db, system_id, user, items)


@router.post("/infrastructure-monitoring/{system_id}/events", status_code=status.HTTP_202_ACCEPTED)
def ingest_infra_events(
    system_id: uuid.UUID,
    events: list[InfrastructureMonitoringEvent],
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    items = [
        EventIngestItem(
            event_type=f"infra.{e.infra_type}",
            event_category="Infrastructure Changes",
            event_source="infrastructure_engine",
            component_type=e.infra_type,
            component_name=f"{e.host_name}:{e.component_name}",
            source_event_id=e.source_event_id,
            occurred_at=e.occurred_at,
            metadata=e.metrics,
        )
        for e in events
    ]
    return _ingest_list(db, system_id, user, items)
