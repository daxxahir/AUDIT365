from __future__ import annotations

import uuid
from fastapi import HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.models.identity import InternalUser
from app.models.organization import AuditEngagement, ConnectedSystem, EngagementAssignment
from app.permissions.dependencies import get_user_roles_and_permissions


def is_global_org_role(db: Session, user: InternalUser) -> bool:
    roles, perms = get_user_roles_and_permissions(db, user.id)
    return "Super Admin" in roles or "Audit Manager" in roles or "engagements.approve" in perms


def get_assigned_engagement_ids(db: Session, user_id: uuid.UUID) -> list[uuid.UUID]:
    return list(
        db.scalars(
            select(EngagementAssignment.engagement_id).where(EngagementAssignment.user_id == user_id)
        ).all()
    )


def assert_engagement_access(db: Session, user: InternalUser, engagement_id: uuid.UUID) -> AuditEngagement:
    engagement = db.get(AuditEngagement, engagement_id)
    if not engagement:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Engagement not found")
    if is_global_org_role(db, user):
        return engagement
    assigned = db.scalar(
        select(EngagementAssignment.id).where(
            EngagementAssignment.engagement_id == engagement_id,
            EngagementAssignment.user_id == user.id,
        )
    )
    if not assigned:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not assigned to this engagement")
    return engagement


def assert_client_access(db: Session, user: InternalUser, client_id: uuid.UUID) -> None:
    allowed = db.scalar(
        text("SELECT public.fn_check_user_client_access(:user_id, :client_id)"),
        {"user_id": user.id, "client_id": client_id},
    )
    if not allowed:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No access to this client")


def assert_system_access(db: Session, user: InternalUser, system_id: uuid.UUID) -> ConnectedSystem:
    system = db.get(ConnectedSystem, system_id)
    if not system:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connected system not found")
    assert_engagement_access(db, user, system.engagement_id)
    return system
