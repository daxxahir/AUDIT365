from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.governance import LegalHold
from app.models.identity import InternalUser
from app.models.organization import (
    AuditEngagement,
    Client,
    ClientAuthorization,
    EngagementAssignment,
    EngagementScope,
)
from app.permissions.dependencies import record_access_log, require_permission
from app.permissions.isolation import assert_engagement_access, get_assigned_engagement_ids, is_global_org_role
from app.schemas.organization import (
    AssignmentCreateRequest,
    AssignmentOut,
    EngagementCreateRequest,
    EngagementOut,
    EngagementStatusUpdateRequest,
    ScopeCreateRequest,
    ScopeOut,
)

router = APIRouter(prefix="/api/v1/engagements", tags=["engagements"])


@router.get("", response_model=list[EngagementOut])
def list_engagements(
    user: InternalUser = Depends(require_permission("engagements.read")),
    db: Session = Depends(get_db),
) -> list[EngagementOut]:
    if is_global_org_role(db, user):
        rows = db.scalars(select(AuditEngagement).order_by(AuditEngagement.created_at.desc())).all()
    else:
        eng_ids = get_assigned_engagement_ids(db, user.id)
        rows = db.scalars(select(AuditEngagement).where(AuditEngagement.id.in_(eng_ids)).order_by(AuditEngagement.created_at.desc())).all() if eng_ids else []
    return [
        EngagementOut(
            id=e.id,
            client_id=e.client_id,
            authorization_id=e.authorization_id,
            engagement_type=e.engagement_type,
            title=e.title,
            status=e.status,
            retention_days=e.retention_days,
            approved_at=e.approved_at,
            created_at=e.created_at,
        )
        for e in rows
    ]


@router.post("", response_model=EngagementOut, status_code=status.HTTP_201_CREATED)
def create_engagement(
    payload: EngagementCreateRequest,
    request: Request,
    user: InternalUser = Depends(require_permission("engagements.create")),
    db: Session = Depends(get_db),
) -> EngagementOut:
    if not db.get(Client, payload.client_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found")
    if payload.authorization_id:
        auth = db.get(ClientAuthorization, payload.authorization_id)
        if not auth or auth.client_id != payload.client_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid authorization for client")
    eng = AuditEngagement(**payload.model_dump(), status="draft", created_by_id=user.id)
    db.add(eng)
    db.commit()
    db.refresh(eng)
    record_access_log(db, action="engagements.create", status_val="success", user_id=user.id, actor_email=user.email, resource_type="audit_engagement", resource_id=str(eng.id), request=request)
    return EngagementOut(
        id=eng.id,
        client_id=eng.client_id,
        authorization_id=eng.authorization_id,
        engagement_type=eng.engagement_type,
        title=eng.title,
        status=eng.status,
        retention_days=eng.retention_days,
        approved_at=eng.approved_at,
        created_at=eng.created_at,
    )


@router.patch("/{engagement_id}/status", response_model=EngagementOut)
def update_engagement_status(
    engagement_id: uuid.UUID,
    payload: EngagementStatusUpdateRequest,
    request: Request,
    user: InternalUser = Depends(require_permission("engagements.approve")),
    db: Session = Depends(get_db),
) -> EngagementOut:
    eng = db.get(AuditEngagement, engagement_id)
    if not eng:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Engagement not found")

    if payload.status in ("approved", "active"):
        if not eng.authorization_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Approved authorization required before activating engagement")
        auth = db.get(ClientAuthorization, eng.authorization_id)
        now = datetime.now(timezone.utc)
        if not auth or auth.status != "approved" or (auth.expires_at and auth.expires_at <= now):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client authorization must be approved and unexpired")
        if payload.status == "approved":
            eng.approved_by_id = user.id
            eng.approved_at = now

    eng.status = payload.status
    db.commit()
    db.refresh(eng)
    record_access_log(db, action=f"engagements.status:{payload.status}", status_val="success", user_id=user.id, actor_email=user.email, resource_type="audit_engagement", resource_id=str(eng.id), request=request)
    return EngagementOut(
        id=eng.id,
        client_id=eng.client_id,
        authorization_id=eng.authorization_id,
        engagement_type=eng.engagement_type,
        title=eng.title,
        status=eng.status,
        retention_days=eng.retention_days,
        approved_at=eng.approved_at,
        created_at=eng.created_at,
    )


@router.post("/{engagement_id}/scopes", response_model=ScopeOut, status_code=status.HTTP_201_CREATED)
def add_scope(
    engagement_id: uuid.UUID,
    payload: ScopeCreateRequest,
    user: InternalUser = Depends(require_permission("engagements.update")),
    db: Session = Depends(get_db),
) -> ScopeOut:
    assert_engagement_access(db, user, engagement_id)
    scope = EngagementScope(engagement_id=engagement_id, **payload.model_dump())
    db.add(scope)
    db.commit()
    db.refresh(scope)
    return ScopeOut(
        id=scope.id,
        engagement_id=scope.engagement_id,
        scope_category=scope.scope_category,
        access_level=scope.access_level,
        permitted_operations=scope.permitted_operations,
        collection_methods=scope.collection_methods,
    )


@router.get("/{engagement_id}/assignments")
def list_assignments(
    engagement_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("engagements.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, str]]:
    assert_engagement_access(db, user, engagement_id)
    rows = db.execute(
        select(EngagementAssignment, InternalUser)
        .join(InternalUser, InternalUser.id == EngagementAssignment.user_id)
        .where(EngagementAssignment.engagement_id == engagement_id)
    ).all()
    return [
        {
            "id": str(a.id),
            "engagement_id": str(a.engagement_id),
            "user_id": str(a.user_id),
            "email": u.email,
            "display_name": u.display_name,
            "assignment_role": a.assignment_role,
        }
        for a, u in rows
    ]


@router.post("/{engagement_id}/assignments", response_model=AssignmentOut, status_code=status.HTTP_201_CREATED)
def assign_auditor(
    engagement_id: uuid.UUID,
    payload: AssignmentCreateRequest,
    user: InternalUser = Depends(require_permission("engagements.update")),
    db: Session = Depends(get_db),
) -> AssignmentOut:
    assert_engagement_access(db, user, engagement_id)
    target_user = db.get(InternalUser, payload.user_id)
    if not target_user or target_user.status != "active":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only active users may be assigned")
    if db.scalar(select(EngagementAssignment).where(EngagementAssignment.engagement_id == engagement_id, EngagementAssignment.user_id == payload.user_id)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="User already assigned to engagement")
    assignment = EngagementAssignment(engagement_id=engagement_id, **payload.model_dump())
    db.add(assignment)
    db.commit()
    db.refresh(assignment)
    return AssignmentOut(
        id=assignment.id,
        engagement_id=assignment.engagement_id,
        user_id=assignment.user_id,
        role_in_engagement=assignment.role_in_engagement,
        assigned_at=assignment.assigned_at,
    )


@router.delete("/{engagement_id}")
def delete_engagement(
    engagement_id: uuid.UUID,
    request: Request,
    user: InternalUser = Depends(require_permission("engagements.update")),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    eng = assert_engagement_access(db, user, engagement_id)
    if db.scalar(select(LegalHold.id).where(LegalHold.client_id == eng.client_id, LegalHold.active.is_(True))):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cannot delete engagement under active legal hold")
    db.delete(eng)
    db.commit()
    record_access_log(db, action="engagements.delete", status_val="success", user_id=user.id, actor_email=user.email, resource_type="audit_engagement", resource_id=str(engagement_id), request=request)
    return {"deleted": True}
