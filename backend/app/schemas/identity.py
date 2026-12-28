from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.core.security import validate_password_strength


class BootstrapAdminRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=2, max_length=255)
    password: str = Field(min_length=12, max_length=128)

    @field_validator("password")
    @classmethod
    def _strong_pw(cls, v: str) -> str:
        return validate_password_strength(v)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RefreshRequest(BaseModel):
    refresh_token: str | None = Field(default=None, min_length=10)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=12, max_length=128)

    @field_validator("new_password")
    @classmethod
    def _strong_new_pw(cls, v: str) -> str:
        return validate_password_strength(v)


class AdminResetPasswordRequest(BaseModel):
    new_password: str = Field(min_length=12, max_length=128)
    must_change_password: bool = True

    @field_validator("new_password")
    @classmethod
    def _strong_reset_pw(cls, v: str) -> str:
        return validate_password_strength(v)


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class UserOut(BaseModel):
    id: uuid.UUID
    email: EmailStr
    display_name: str
    status: str
    must_change_password: bool
    roles: list[str]
    permissions: list[str]
    created_at: datetime


class UserCreateRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=2, max_length=255)
    password: str = Field(min_length=12, max_length=128)
    role_names: list[str] = Field(default_factory=list)

    @field_validator("password")
    @classmethod
    def _strong_user_pw(cls, v: str) -> str:
        return validate_password_strength(v)


class UserUpdateRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=2, max_length=255)
    status: str | None = Field(default=None, pattern="^(active|inactive|locked)$")
    role_names: list[str] | None = None


class PermissionOut(BaseModel):
    id: uuid.UUID
    code: str
    module: str
    description: str | None


class RoleOut(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    is_system: bool
    permissions: list[str]


class RoleCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: str | None = None
    permission_codes: list[str] = Field(default_factory=list)


class RoleUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    description: str | None = None


class RolePermissionsUpdateRequest(BaseModel):
    permission_codes: list[str]


class SessionOut(BaseModel):
    id: uuid.UUID
    family_id: uuid.UUID
    expires_at: datetime
    revoked_at: datetime | None
    ip_address: str | None
    user_agent: str | None
    created_at: datetime


class AccessLogOut(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID | None
    actor_email: str | None
    action: str
    resource_type: str | None
    resource_id: str | None
    status: str
    ip_address: str | None
    request_id: str | None
    details: dict[str, Any]
    created_at: datetime
