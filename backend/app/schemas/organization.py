from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ClientCreateRequest(BaseModel):
    client_code: str = Field(min_length=2, max_length=64)
    company_name: str = Field(min_length=2, max_length=255)
    legal_name: str | None = None
    industry: str | None = None
    business_type: str | None = None
    registration_number: str | None = None
    website: str | None = None
    email: str | None = None
    phone: str | None = None
    address: str | None = None
    country: str | None = None
    state: str | None = None
    city: str | None = None
    description: str | None = None
    internal_notes: str | None = None
    status: str = Field(default="prospect", pattern="^(prospect|active|inactive|archived)$")
    risk_classification: str = Field(default="medium", pattern="^(low|medium|high|critical)$")


class ClientUpdateRequest(BaseModel):
    company_name: str | None = Field(default=None, min_length=2, max_length=255)
    legal_name: str | None = None
    industry: str | None = None
    status: str | None = Field(default=None, pattern="^(prospect|active|inactive|archived)$")
    risk_classification: str | None = Field(default=None, pattern="^(low|medium|high|critical)$")


class ClientOut(BaseModel):
    id: uuid.UUID
    client_code: str
    company_name: str
    legal_name: str | None
    industry: str | None
    status: str
    risk_classification: str
    created_at: datetime


class ContactCreateRequest(BaseModel):
    contact_type: str = Field(default="primary", pattern="^(primary|technical|it_admin|security|finance|management|other)$")
    full_name: str = Field(min_length=2, max_length=255)
    title: str | None = None
    email: str | None = None
    phone: str | None = None
    is_primary: bool = False


class ContactOut(BaseModel):
    id: uuid.UUID
    client_id: uuid.UUID
    contact_type: str
    full_name: str
    title: str | None
    email: str | None
    phone: str | None
    is_primary: bool


class AuthorizationCreateRequest(BaseModel):
    authorization_type: str = Field(min_length=2, max_length=64)
    title: str = Field(min_length=2, max_length=255)
    authorized_by_name: str = Field(min_length=2, max_length=255)
    authorized_by_email: str | None = None
    permitted_access_level: str = Field(default="read_only", pattern="^(read_only|elevated_read|administrator)$")
    document_hash: str = Field(min_length=16, max_length=64)
    storage_ref: str = Field(min_length=3, max_length=512)
    valid_from: datetime | None = None
    expires_at: datetime | None = None


class AuthorizationOut(BaseModel):
    id: uuid.UUID
    client_id: uuid.UUID
    authorization_type: str
    title: str
    authorized_by_name: str
    permitted_access_level: str
    status: str
    document_hash: str
    approved_at: datetime | None
    revoked_at: datetime | None
    expires_at: datetime | None


class EngagementCreateRequest(BaseModel):
    client_id: uuid.UUID
    authorization_id: uuid.UUID | None = None
    engagement_type: str = Field(default="continuous", pattern="^(continuous|configuration|database|application|security|infrastructure|api|custom)$")
    title: str = Field(min_length=2, max_length=255)
    description: str | None = None
    retention_days: int = Field(default=365, ge=30, le=3650)


class EngagementStatusUpdateRequest(BaseModel):
    status: str = Field(pattern="^(draft|pending_approval|approved|active|under_review|completed|archived|suspended)$")


class EngagementOut(BaseModel):
    id: uuid.UUID
    client_id: uuid.UUID
    authorization_id: uuid.UUID | None
    engagement_type: str
    title: str
    status: str
    retention_days: int
    approved_at: datetime | None
    created_at: datetime


class ScopeCreateRequest(BaseModel):
    scope_category: str = Field(min_length=2, max_length=64)
    access_level: str = Field(default="read_only", pattern="^(read_only|elevated_read|administrator)$")
    permitted_operations: list[str] = Field(default_factory=list)
    collection_methods: list[str] = Field(default_factory=list)
    notes: str | None = None


class ScopeOut(BaseModel):
    id: uuid.UUID
    engagement_id: uuid.UUID
    scope_category: str
    access_level: str
    permitted_operations: list[str]
    collection_methods: list[str]


class AssignmentCreateRequest(BaseModel):
    user_id: uuid.UUID
    role_in_engagement: str = Field(default="auditor", pattern="^(audit_manager|lead_auditor|senior_auditor|auditor|reviewer|observer)$")


class AssignmentOut(BaseModel):
    id: uuid.UUID
    engagement_id: uuid.UUID
    user_id: uuid.UUID
    role_in_engagement: str
    assigned_at: datetime


class SystemCreateRequest(BaseModel):
    client_id: uuid.UUID
    engagement_id: uuid.UUID | None = None
    name: str = Field(min_length=2, max_length=255)
    system_type: str = Field(min_length=2, max_length=64)
    hosting_model: str = Field(default="cloud", pattern="^(on_premises|cloud|hybrid|private_cloud)$")
    description: str | None = None


class SystemOut(BaseModel):
    id: uuid.UUID
    client_id: uuid.UUID
    engagement_id: uuid.UUID
    name: str
    system_type: str
    hosting_model: str
    status: str
    created_at: datetime


class EnvironmentCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    environment_type: str = Field(default="production", pattern="^(production|staging|development|testing|dr)$")
    base_url: str | None = None
    notes: str | None = None


class EnvironmentOut(BaseModel):
    id: uuid.UUID
    system_id: uuid.UUID
    name: str
    environment_type: str
    base_url: str | None


class ConnectorCreateRequest(BaseModel):
    system_id: uuid.UUID
    environment_id: uuid.UUID | None = None
    connector_type: str = Field(min_length=2, max_length=64)
    name: str = Field(min_length=2, max_length=255)
    config: dict[str, Any] = Field(default_factory=dict)
    secret_payload: str | None = None


class ConnectorOut(BaseModel):
    id: uuid.UUID
    client_id: uuid.UUID
    engagement_id: uuid.UUID
    system_id: uuid.UUID
    environment_id: uuid.UUID | None
    connector_type: str
    name: str
    status: str
    config: dict[str, Any]
    created_at: datetime
