from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

EVENT_CATEGORIES = Literal[
    "Application Activity",
    "Configuration Change",
    "Database Activity",
    "Authentication and Access",
    "API and Integration",
    "Runtime and Function Execution",
    "File and Code Changes",
    "Infrastructure Changes",
    "System Discovery",
    "Snapshot Comparison",
    "Security Events",
    "Unknown / Unclassified",
]


class PropertyChangeInput(BaseModel):
    field_name: str | None = None
    property_name: str | None = None
    old_value: Any = None
    new_value: Any = None


class EventIngestItem(BaseModel):
    event_type: str = Field(min_length=2, max_length=120)
    event_category: EVENT_CATEGORIES = "Unknown / Unclassified"
    event_source: str = Field(min_length=2, max_length=120)
    actor_id: str | None = None
    actor_name: str | None = None
    actor_type: str = "unknown"
    source_ip: str | None = None
    session_id: str | None = None
    component_type: str | None = None
    component_name: str | None = None
    module: str | None = None
    record_id: str | None = None
    field_name: str | None = None
    property_name: str | None = None
    old_value: Any = None
    new_value: Any = None
    property_changes: list[PropertyChangeInput] = Field(default_factory=list)
    source_method: str | None = None
    detection_method: str = "connector_ingest"
    change_operation_id: str | None = None
    correlation_id: str | None = None
    correlation_confidence: str = Field(default="confirmed", pattern="^(confirmed|inferred)$")
    source_event_id: str | None = None
    occurred_at: datetime | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class BatchIngestRequest(BaseModel):
    system_id: uuid.UUID
    connector_id: uuid.UUID | None = None
    events: list[EventIngestItem] = Field(min_length=1, max_length=1000)


class BatchIngestResponse(BaseModel):
    accepted: int
    duplicates: int
    event_ids: list[uuid.UUID]


class AuditEventOut(BaseModel):
    id: uuid.UUID
    client_id: uuid.UUID
    engagement_id: uuid.UUID
    system_id: uuid.UUID
    connector_id: uuid.UUID | None
    event_type: str
    event_category: str
    event_source: str
    actor_id: str | None
    actor_name: str | None
    actor_type: str
    component_type: str | None
    component_name: str | None
    record_id: str | None
    field_name: str | None
    property_name: str | None
    old_value: Any
    new_value: Any
    change_operation_id: str | None
    correlation_id: str | None
    occurred_at: datetime | None
    observed_at: datetime
    sequence_no: int
    integrity_hash: str
    metadata: dict[str, Any]


class CheckpointUpsertRequest(BaseModel):
    system_id: uuid.UUID
    connector_id: uuid.UUID | None = None
    checkpoint_type: str = Field(min_length=2, max_length=64)
    cursor_value: str | None = None
    source_timestamp: datetime | None = None
    sequence_no: int | None = None
    binlog_file: str | None = None
    binlog_pos: int | None = None
    gtid: str | None = None
    details: dict[str, Any] = Field(default_factory=dict)


class CoverageUpsertRequest(BaseModel):
    system_id: uuid.UUID
    capability_key: str = Field(min_length=2, max_length=120)
    state: str = Field(default="configured", pattern="^(not_configured|authorization_required|configured|active|verified|partially_covered|degraded|failed|unsupported|suspended)$")
    supported: bool = False
    authorized: bool = False
    configured: bool = False
    active: bool = False
    verified: bool = False
    gap_reason: str | None = None
