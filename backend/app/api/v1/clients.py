from __future__ import annotations

import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.governance import LegalHold
from app.models.identity import InternalUser
from app.models.organization import AuditEngagement, Client, ClientAuthorization, ClientContact
from app.permissions.dependencies import record_access_log, require_permission
from app.permissions.isolation import assert_client_access, get_assigned_engagement_ids, is_global_org_role
from app.schemas.organization import (
    AuthorizationCreateRequest,
    AuthorizationOut,
    ClientCreateRequest,
    ClientOut,
    ClientUpdateRequest,
    ContactCreateRequest,
    ContactOut,
)

router = APIRouter(prefix="/api/v1/clients", tags=["clients"])


@router.get("", response_model=list[ClientOut])
def list_clients(
    user: InternalUser = Depends(require_permission("clients.read")),
    db: Session = Depends(get_db),
) -> list[ClientOut]:
    if is_global_org_role(db, user):
        rows = db.scalars(select(Client).order_by(Client.created_at.desc())).all()
    else:
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        client_ids = list(db.scalars(select(AuditEngagement.client_id).where(AuditEngagement.id.in_(eng_ids))).all())
        rows = db.scalars(select(Client).where(Client.id.in_(client_ids)).order_by(Client.created_at.desc())).all() if client_ids else []
    return [
        ClientOut(
            id=c.id,
            client_code=c.client_code,
            company_name=c.company_name,
            legal_name=c.legal_name,
            industry=c.industry,
            status=c.status,
            risk_classification=c.risk_classification,
            created_at=c.created_at,
        )
        for c in rows
    ]


@router.post("", response_model=ClientOut, status_code=status.HTTP_201_CREATED)
def create_client(
    payload: ClientCreateRequest,
    request: Request,
    user: InternalUser = Depends(require_permission("clients.create")),
    db: Session = Depends(get_db),
) -> ClientOut:
    if db.scalar(select(Client).where(Client.client_code == payload.client_code)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Client code already exists")
    client = Client(**payload.model_dump(), created_by_id=user.id)
    db.add(client)
    db.commit()
    db.refresh(client)
    record_access_log(db, action="clients.create", status_val="success", user_id=user.id, actor_email=user.email, resource_type="client", resource_id=str(client.id), request=request)
    return ClientOut(
        id=client.id,
        client_code=client.client_code,
        company_name=client.company_name,
        legal_name=client.legal_name,
        industry=client.industry,
        status=client.status,
        risk_classification=client.risk_classification,
        created_at=client.created_at,
    )


@router.delete("/{client_id}")
def delete_client(
    client_id: uuid.UUID,
    request: Request,
    user: InternalUser = Depends(require_permission("clients.delete")),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found")
    assert_client_access(db, user, client_id)
    if db.scalar(select(LegalHold.id).where(LegalHold.client_id == client_id, LegalHold.active.is_(True))):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cannot delete client under active legal hold")
    db.delete(client)
    db.commit()
    record_access_log(db, action="clients.delete", status_val="success", user_id=user.id, actor_email=user.email, resource_type="client", resource_id=str(client_id), request=request)
    return {"deleted": True}


@router.get("/{client_id}", response_model=ClientOut)
def get_client(
    client_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("clients.read")),
    db: Session = Depends(get_db),
) -> ClientOut:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found")
    assert_client_access(db, user, client_id)
    return ClientOut(
        id=client.id,
        client_code=client.client_code,
        company_name=client.company_name,
        legal_name=client.legal_name,
        industry=client.industry,
        status=client.status,
        risk_classification=client.risk_classification,
        created_at=client.created_at,
    )


@router.patch("/{client_id}", response_model=ClientOut)
def update_client(
    client_id: uuid.UUID,
    payload: ClientUpdateRequest,
    request: Request,
    user: InternalUser = Depends(require_permission("clients.update")),
    db: Session = Depends(get_db),
) -> ClientOut:
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found")
    assert_client_access(db, user, client_id)
    updates = payload.model_dump(exclude_unset=True)
    changes: dict[str, dict[str, object]] = {}
    for field, new_val in updates.items():
        old_val = getattr(client, field)
        if old_val != new_val:
            changes[field] = {"old": old_val, "new": new_val}
            setattr(client, field, new_val)
    if changes:
        db.commit()
        db.refresh(client)
        record_access_log(
            db,
            action="clients.update",
            status_val="success",
            user_id=user.id,
            actor_email=user.email,
            resource_type="client",
            resource_id=str(client.id),
            request=request,
            details={"changes": changes},
        )
    return ClientOut(
        id=client.id,
        client_code=client.client_code,
        company_name=client.company_name,
        legal_name=client.legal_name,
        industry=client.industry,
        status=client.status,
        risk_classification=client.risk_classification,
        created_at=client.created_at,
    )
def add_contact(
    client_id: uuid.UUID,
    payload: ContactCreateRequest,
    user: InternalUser = Depends(require_permission("clients.update")),
    db: Session = Depends(get_db),
) -> ContactOut:
    if not db.get(Client, client_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found")
    assert_client_access(db, user, client_id)
    contact = ClientContact(client_id=client_id, **payload.model_dump())
    db.add(contact)
    db.commit()
    db.refresh(contact)
    return ContactOut(
        id=contact.id,
        client_id=contact.client_id,
        contact_type=contact.contact_type,
        full_name=contact.full_name,
        title=contact.title,
        email=contact.email,
        phone=contact.phone,
        is_primary=contact.is_primary,
    )


@router.get("/{client_id}/contacts", response_model=list[ContactOut])
def list_contacts(
    client_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("clients.read")),
    db: Session = Depends(get_db),
) -> list[ContactOut]:
    assert_client_access(db, user, client_id)
    rows = db.scalars(select(ClientContact).where(ClientContact.client_id == client_id)).all()
    return [
        ContactOut(
            id=c.id,
            client_id=c.client_id,
            contact_type=c.contact_type,
            full_name=c.full_name,
            title=c.title,
            email=c.email,
            phone=c.phone,
            is_primary=c.is_primary,
        )
        for c in rows
    ]


@router.get("/{client_id}/authorizations", response_model=list[AuthorizationOut])
def list_authorizations(
    client_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("clients.read")),
    db: Session = Depends(get_db),
) -> list[AuthorizationOut]:
    assert_client_access(db, user, client_id)
    rows = db.scalars(
        select(ClientAuthorization)
        .where(ClientAuthorization.client_id == client_id)
        .order_by(ClientAuthorization.created_at.desc())
    ).all()
    return [
        AuthorizationOut(
            id=auth.id,
            client_id=auth.client_id,
            authorization_type=auth.authorization_type,
            title=auth.title,
            authorized_by_name=auth.authorized_by_name,
            permitted_access_level=auth.permitted_access_level,
            status=auth.status,
            document_hash=auth.document_hash,
            approved_at=auth.approved_at,
            revoked_at=auth.revoked_at,
            expires_at=auth.expires_at,
        )
        for auth in rows
    ]


@router.post("/{client_id}/authorizations", response_model=AuthorizationOut, status_code=status.HTTP_201_CREATED)
def upload_authorization(
    client_id: uuid.UUID,
    payload: AuthorizationCreateRequest,
    user: InternalUser = Depends(require_permission("clients.update")),
    db: Session = Depends(get_db),
) -> AuthorizationOut:
    if not db.get(Client, client_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found")
    assert_client_access(db, user, client_id)
    # Uploading an authorization document NEVER automatically approves it.
    auth = ClientAuthorization(client_id=client_id, status="uploaded", **payload.model_dump())
    db.add(auth)
    db.commit()
    db.refresh(auth)
    return AuthorizationOut(
        id=auth.id,
        client_id=auth.client_id,
        authorization_type=auth.authorization_type,
        title=auth.title,
        authorized_by_name=auth.authorized_by_name,
        permitted_access_level=auth.permitted_access_level,
        status=auth.status,
        document_hash=auth.document_hash,
        approved_at=auth.approved_at,
        revoked_at=auth.revoked_at,
        expires_at=auth.expires_at,
    )


@router.post("/{client_id}/authorizations/{auth_id}/approve", response_model=AuthorizationOut)
def approve_authorization(
    client_id: uuid.UUID,
    auth_id: uuid.UUID,
    request: Request,
    user: InternalUser = Depends(require_permission("engagements.approve")),
    db: Session = Depends(get_db),
) -> AuthorizationOut:
    auth = db.scalar(select(ClientAuthorization).where(ClientAuthorization.id == auth_id, ClientAuthorization.client_id == client_id))
    if not auth:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Authorization not found")
    if auth.status == "revoked":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot approve a revoked authorization")
    auth.status = "approved"
    auth.approved_by_id = user.id
    auth.approved_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(auth)
    record_access_log(db, action="authorizations.approve", status_val="success", user_id=user.id, actor_email=user.email, resource_type="client_authorization", resource_id=str(auth.id), request=request)
    return AuthorizationOut(
        id=auth.id,
        client_id=auth.client_id,
        authorization_type=auth.authorization_type,
        title=auth.title,
        authorized_by_name=auth.authorized_by_name,
        permitted_access_level=auth.permitted_access_level,
        status=auth.status,
        document_hash=auth.document_hash,
        approved_at=auth.approved_at,
        revoked_at=auth.revoked_at,
        expires_at=auth.expires_at,
    )


@router.post("/{client_id}/authorizations/{auth_id}/revoke", response_model=AuthorizationOut)
def revoke_authorization(
    client_id: uuid.UUID,
    auth_id: uuid.UUID,
    request: Request,
    reason: str = "Revoked by auditor",
    user: InternalUser = Depends(require_permission("engagements.approve")),
    db: Session = Depends(get_db),
) -> AuthorizationOut:
    auth = db.scalar(select(ClientAuthorization).where(ClientAuthorization.id == auth_id, ClientAuthorization.client_id == client_id))
    if not auth:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Authorization not found")
    auth.status = "revoked"
    auth.revoked_at = datetime.now(timezone.utc)
    auth.revocation_reason = reason
    db.commit()
    db.refresh(auth)
    record_access_log(db, action="authorizations.revoke", status_val="success", user_id=user.id, actor_email=user.email, resource_type="client_authorization", resource_id=str(auth.id), request=request)
    return AuthorizationOut(
        id=auth.id,
        client_id=auth.client_id,
        authorization_type=auth.authorization_type,
        title=auth.title,
        authorized_by_name=auth.authorized_by_name,
        permitted_access_level=auth.permitted_access_level,
        status=auth.status,
        document_hash=auth.document_hash,
        approved_at=auth.approved_at,
        revoked_at=auth.revoked_at,
        expires_at=auth.expires_at,
    )
