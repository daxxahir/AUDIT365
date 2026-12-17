from __future__ import annotations

import uuid
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from sqlalchemy import select, text
from sqlalchemy.orm import Session, selectinload

from app.core.logging import request_id_ctx
from app.core.security import decode_access_token
from app.database.session import get_db
from app.models.identity import (
    AuditAccessLog,
    InternalUser,
    Permission,
    Role,
    RolePermission,
    UserRole,
)

bearer_scheme = HTTPBearer(auto_error=False)

DEFAULT_PERMISSIONS: list[tuple[str, str, str]] = [
    ("clients.read", "clients", "Read clients and contacts"),
    ("clients.create", "clients", "Create clients and contacts"),
    ("clients.update", "clients", "Update clients, contacts, and authorizations"),
    ("clients.delete", "clients", "Archive or delete clients"),
    ("engagements.read", "engagements", "Read audit engagements and scopes"),
    ("engagements.create", "engagements", "Create audit engagements"),
    ("engagements.update", "engagements", "Update engagements, scopes, and assignments"),
    ("engagements.approve", "engagements", "Approve audit engagements and authorizations"),
    ("systems.read", "systems", "Read connected systems and environments"),
    ("systems.create", "systems", "Register connected systems"),
    ("systems.update", "systems", "Update connected systems and environments"),
    ("systems.connect", "systems", "Configure and test system connectors"),
    ("audit_events.read", "audit_events", "Read audit events and snapshots"),
    ("audit_events.ingest", "audit_events", "Ingest audit events and snapshots"),
    ("audit_events.export", "audit_events", "Export audit events"),
    ("evidence.read", "evidence", "Read evidence metadata"),
    ("evidence.upload", "evidence", "Upload evidence artifacts"),
    ("evidence.download", "evidence", "Download evidence artifacts"),
    ("findings.read", "findings", "Read findings and investigations"),
    ("findings.create", "findings", "Create findings and investigations"),
    ("findings.update", "findings", "Update findings and investigations"),
    ("findings.close", "findings", "Close findings and approve reports"),
    ("users.read", "users", "Read internal users"),
    ("users.create", "users", "Create internal users"),
    ("users.update", "users", "Update internal users and assignments"),
    ("roles.read", "roles", "Read roles and permissions"),
    ("roles.manage", "roles", "Create and modify roles and permissions"),
    ("settings.read", "settings", "Read platform settings and access logs"),
    ("settings.manage", "settings", "Manage platform security, backups, and retention"),
    ("ai.query", "ai", "Query AI audit assistant"),
    ("ai.manage", "ai", "Configure AI providers and models"),
]

ROLE_DEFINITIONS: dict[str, tuple[str, list[str]]] = {
    "Super Admin": ("Full administrative and security access", [p[0] for p in DEFAULT_PERMISSIONS]),
    "Audit Manager": (
        "Manage clients, engagements, approvals, findings, and reports",
        [
            "clients.read", "clients.create", "clients.update",
            "engagements.read", "engagements.create", "engagements.update", "engagements.approve",
            "systems.read", "systems.create", "systems.update", "systems.connect",
            "audit_events.read", "audit_events.export",
            "evidence.read", "evidence.upload", "evidence.download",
            "findings.read", "findings.create", "findings.update", "findings.close",
            "users.read", "roles.read", "ai.query",
        ],
    ),
    "Senior Auditor": (
        "Lead audits, manage systems, investigate findings, and draft reports",
        [
            "clients.read", "engagements.read", "engagements.update",
            "systems.read", "systems.create", "systems.update", "systems.connect",
            "audit_events.read", "audit_events.export",
            "evidence.read", "evidence.upload", "evidence.download",
            "findings.read", "findings.create", "findings.update",
            "ai.query",
        ],
    ),
    "Auditor": (
        "Conduct monitoring, inspect events, upload evidence, and create findings",
        [
            "clients.read", "engagements.read", "systems.read",
            "audit_events.read", "evidence.read", "evidence.upload",
            "findings.read", "findings.create", "findings.update", "ai.query",
        ],
    ),
    "Reviewer": (
        "Review findings, evidence, and reports",
        [
            "clients.read", "engagements.read", "systems.read",
            "audit_events.read", "evidence.read", "evidence.download",
            "findings.read", "findings.close", "ai.query",
        ],
    ),
    "Viewer": (
        "Read-only access to authorized audit views",
        ["clients.read", "engagements.read", "systems.read", "audit_events.read", "evidence.read", "findings.read"],
    ),
    "Security Admin": (
        "Manage users, roles, security settings, and access logs",
        [
            "users.read", "users.create", "users.update",
            "roles.read", "roles.manage",
            "settings.read", "settings.manage",
            "audit_events.read", "ai.manage",
        ],
    ),
}


def seed_rbac(db: Session) -> None:
    existing_perms = {p.code: p for p in db.scalars(select(Permission)).all()}
    for code, module, desc in DEFAULT_PERMISSIONS:
        if code not in existing_perms:
            perm = Permission(code=code, module=module, description=desc)
            db.add(perm)
            db.flush()
            existing_perms[code] = perm

    existing_roles = {r.name: r for r in db.scalars(select(Role)).all()}
    for role_name, (desc, perm_codes) in ROLE_DEFINITIONS.items():
        role = existing_roles.get(role_name)
        if not role:
            role = Role(name=role_name, description=desc, is_system=True)
            db.add(role)
            db.flush()
            existing_roles[role_name] = role
        current_rp = {
            rp.permission_id
            for rp in db.scalars(select(RolePermission).where(RolePermission.role_id == role.id)).all()
        }
        for code in perm_codes:
            perm = existing_perms[code]
            if perm.id not in current_rp:
                db.add(RolePermission(role_id=role.id, permission_id=perm.id))
    db.commit()
    db.info.pop("_rbac_cache", None)


def get_user_roles_and_permissions(db: Session, user_id: uuid.UUID) -> tuple[list[str], set[str]]:
    cache: dict[uuid.UUID, tuple[list[str], set[str]]] = db.info.setdefault("_rbac_cache", {})
    if user_id in cache:
        roles, perms = cache[user_id]
        return list(roles), set(perms)

    rows = db.execute(
        text("SELECT role_name, permission_code FROM public.fn_get_user_roles_permissions(:user_id)"),
        {"user_id": user_id},
    ).all()
    role_names: list[str] = []
    seen_roles: set[str] = set()
    perms: set[str] = set()
    for role_name, perm_code in rows:
        if role_name and role_name not in seen_roles:
            seen_roles.add(role_name)
            role_names.append(role_name)
        if perm_code:
            perms.add(perm_code)
    cache[user_id] = (role_names, perms)
    return list(role_names), set(perms)


def record_access_log(
    db: Session,
    *,
    action: str,
    status_val: str,
    user_id: uuid.UUID | None = None,
    actor_email: str | None = None,
    resource_type: str | None = None,
    resource_id: str | None = None,
    request: Request | None = None,
    details: dict | None = None,
) -> None:
    log = AuditAccessLog(
        user_id=user_id,
        actor_email=actor_email,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        status=status_val,
        ip_address=request.client.host if request and request.client else None,
        user_agent=request.headers.get("user-agent") if request else None,
        request_id=request_id_ctx.get(),
        details=details or {},
    )
    db.add(log)
    db.commit()


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> InternalUser:
    if credentials is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    try:
        payload = decode_access_token(credentials.credentials)
        user_id = uuid.UUID(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")

    user = db.get(InternalUser, user_id)
    if not user or user.status != "active":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User inactive or not found")
    return user


def require_permission(permission_code: str):
    def _checker(
        request: Request,
        user: InternalUser = Depends(get_current_user),
        db: Session = Depends(get_db),
    ) -> InternalUser:
        _, perms = get_user_roles_and_permissions(db, user.id)
        if permission_code not in perms:
            record_access_log(
                db,
                action=f"permission.denied:{permission_code}",
                status_val="denied",
                user_id=user.id,
                actor_email=user.email,
                resource_type="permission",
                resource_id=permission_code,
                request=request,
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Missing required permission: {permission_code}",
            )
        return user

    return _checker
