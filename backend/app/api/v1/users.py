from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.database.session import get_db
from app.models.identity import (
    AuditAccessLog,
    InternalUser,
    Permission,
    RefreshSession,
    Role,
    RolePermission,
    UserRole,
)
from app.permissions.dependencies import (
    get_user_roles_and_permissions,
    record_access_log,
    require_permission,
)
from app.schemas.identity import (
    AccessLogOut,
    AdminResetPasswordRequest,
    PermissionOut,
    RoleCreateRequest,
    RoleOut,
    RolePermissionsUpdateRequest,
    UserCreateRequest,
    UserOut,
    UserUpdateRequest,
)

router = APIRouter(prefix="/api/v1", tags=["users-rbac"])


def _to_user_out(db: Session, user: InternalUser) -> UserOut:
    roles, perms = get_user_roles_and_permissions(db, user.id)
    return UserOut(
        id=user.id,
        email=user.email,
        display_name=user.display_name,
        status=user.status,
        must_change_password=user.must_change_password,
        roles=roles,
        permissions=sorted(perms),
        created_at=user.created_at,
    )


@router.get("/users", response_model=list[UserOut])
def list_users(
    _: InternalUser = Depends(require_permission("users.read")),
    db: Session = Depends(get_db),
) -> list[UserOut]:
    users = db.scalars(select(InternalUser).order_by(InternalUser.created_at.desc())).all()
    return [_to_user_out(db, u) for u in users]


@router.post("/users", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: UserCreateRequest,
    request: Request,
    actor: InternalUser = Depends(require_permission("users.create")),
    db: Session = Depends(get_db),
) -> UserOut:
    if db.scalar(select(InternalUser).where(InternalUser.email == payload.email.lower())):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already exists")

    user = InternalUser(
        email=payload.email.lower(),
        display_name=payload.display_name,
        password_hash=hash_password(payload.password),
        must_change_password=True,
    )
    db.add(user)
    db.flush()

    if payload.role_names:
        roles = db.scalars(select(Role).where(Role.name.in_(payload.role_names))).all()
        if len(roles) != len(set(payload.role_names)):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="One or more roles not found")
        for r in roles:
            db.add(UserRole(user_id=user.id, role_id=r.id))
    db.commit()
    db.refresh(user)
    record_access_log(db, action="users.create", status_val="success", user_id=actor.id, actor_email=actor.email, resource_type="internal_user", resource_id=str(user.id), request=request)
    return _to_user_out(db, user)


@router.patch("/users/{user_id}", response_model=UserOut)
def update_user(
    user_id: uuid.UUID,
    payload: UserUpdateRequest,
    request: Request,
    actor: InternalUser = Depends(require_permission("users.update")),
    db: Session = Depends(get_db),
) -> UserOut:
    user = db.get(InternalUser, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if payload.display_name is not None:
        user.display_name = payload.display_name
    if payload.status is not None:
        user.status = payload.status
        if payload.status == "active":
            user.failed_login_attempts = 0
            user.locked_until = None
    if payload.role_names is not None:
        roles = db.scalars(select(Role).where(Role.name.in_(payload.role_names))).all()
        if len(roles) != len(set(payload.role_names)):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="One or more roles not found")
        for ur in db.scalars(select(UserRole).where(UserRole.user_id == user.id)).all():
            db.delete(ur)
        db.flush()
        for r in roles:
            db.add(UserRole(user_id=user.id, role_id=r.id))
    db.commit()
    db.refresh(user)
    record_access_log(db, action="users.update", status_val="success", user_id=actor.id, actor_email=actor.email, resource_type="internal_user", resource_id=str(user.id), request=request)
    return _to_user_out(db, user)


@router.post("/users/{user_id}/reset-password")
def admin_reset_password(
    user_id: uuid.UUID,
    payload: AdminResetPasswordRequest,
    request: Request,
    actor: InternalUser = Depends(require_permission("users.update")),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    user = db.get(InternalUser, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    user.password_hash = hash_password(payload.new_password)
    user.must_change_password = payload.must_change_password
    now = datetime.now(timezone.utc)
    for s in db.scalars(select(RefreshSession).where(RefreshSession.user_id == user.id, RefreshSession.revoked_at.is_(None))).all():
        s.revoked_at = now
    db.commit()
    record_access_log(db, action="users.reset_password", status_val="success", user_id=actor.id, actor_email=actor.email, resource_type="internal_user", resource_id=str(user.id), request=request)
    return {"reset": True}


@router.delete("/users/{user_id}")
def delete_user(
    user_id: uuid.UUID,
    request: Request,
    actor: InternalUser = Depends(require_permission("users.update")),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    if user_id == actor.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot delete your own active account")
    user = db.get(InternalUser, user_id)
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    db.delete(user)
    db.commit()
    record_access_log(db, action="users.delete", status_val="success", user_id=actor.id, actor_email=actor.email, resource_type="internal_user", resource_id=str(user_id), request=request)
    return {"deleted": True}


@router.get("/permissions", response_model=list[PermissionOut])
def list_permissions(
    _: InternalUser = Depends(require_permission("roles.read")),
    db: Session = Depends(get_db),
) -> list[PermissionOut]:
    perms = db.scalars(select(Permission).order_by(Permission.code)).all()
    return [PermissionOut(id=p.id, code=p.code, module=p.module, description=p.description) for p in perms]


@router.get("/roles", response_model=list[RoleOut])
def list_roles(
    _: InternalUser = Depends(require_permission("roles.read")),
    db: Session = Depends(get_db),
) -> list[RoleOut]:
    roles = db.scalars(select(Role).order_by(Role.name)).all()
    out: list[RoleOut] = []
    for r in roles:
        perm_codes = [
            p.code
            for p in db.scalars(
                select(Permission)
                .join(RolePermission, RolePermission.permission_id == Permission.id)
                .where(RolePermission.role_id == r.id)
                .order_by(Permission.code)
            ).all()
        ]
        out.append(RoleOut(id=r.id, name=r.name, description=r.description, is_system=r.is_system, permissions=perm_codes))
    return out


@router.post("/roles", response_model=RoleOut, status_code=status.HTTP_201_CREATED)
def create_role(
    payload: RoleCreateRequest,
    request: Request,
    actor: InternalUser = Depends(require_permission("roles.manage")),
    db: Session = Depends(get_db),
) -> RoleOut:
    if db.scalar(select(Role).where(Role.name == payload.name)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Role already exists")
    role = Role(name=payload.name, description=payload.description, is_system=False)
    db.add(role)
    db.flush()
    perms = db.scalars(select(Permission).where(Permission.code.in_(payload.permission_codes))).all() if payload.permission_codes else []
    for p in perms:
        db.add(RolePermission(role_id=role.id, permission_id=p.id))
    db.commit()
    record_access_log(db, action="roles.create", status_val="success", user_id=actor.id, actor_email=actor.email, resource_type="role", resource_id=str(role.id), request=request)
    return RoleOut(id=role.id, name=role.name, description=role.description, is_system=role.is_system, permissions=sorted(p.code for p in perms))


@router.put("/roles/{role_id}/permissions", response_model=RoleOut)
def set_role_permissions(
    role_id: uuid.UUID,
    payload: RolePermissionsUpdateRequest,
    request: Request,
    actor: InternalUser = Depends(require_permission("roles.manage")),
    db: Session = Depends(get_db),
) -> RoleOut:
    role = db.get(Role, role_id)
    if not role:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Role not found")
    perms = db.scalars(select(Permission).where(Permission.code.in_(payload.permission_codes))).all() if payload.permission_codes else []
    if len(perms) != len(set(payload.permission_codes)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="One or more permission codes not found")
    for rp in db.scalars(select(RolePermission).where(RolePermission.role_id == role.id)).all():
        db.delete(rp)
    db.flush()
    for p in perms:
        db.add(RolePermission(role_id=role.id, permission_id=p.id))
    db.commit()
    record_access_log(db, action="roles.permissions_updated", status_val="success", user_id=actor.id, actor_email=actor.email, resource_type="role", resource_id=str(role.id), request=request)
    return RoleOut(id=role.id, name=role.name, description=role.description, is_system=role.is_system, permissions=sorted(p.code for p in perms))


@router.get("/security/access-logs", response_model=list[AccessLogOut])
def list_access_logs(
    limit: int = Query(default=100, ge=1, le=500),
    _: InternalUser = Depends(require_permission("settings.read")),
    db: Session = Depends(get_db),
) -> list[AccessLogOut]:
    logs = db.scalars(select(AuditAccessLog).order_by(AuditAccessLog.created_at.desc()).limit(limit)).all()
    return [
        AccessLogOut(
            id=l.id,
            user_id=l.user_id,
            actor_email=l.actor_email,
            action=l.action,
            resource_type=l.resource_type,
            resource_id=l.resource_id,
            status=l.status,
            ip_address=l.ip_address,
            request_id=l.request_id,
            details=l.details,
            created_at=l.created_at,
        )
        for l in logs
    ]
