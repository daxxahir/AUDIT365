from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.connectors import enterprise as _enterprise  # noqa: F401
from app.connectors import frappe as _frappe  # noqa: F401
from app.connectors import mariadb as _mariadb  # noqa: F401
from app.connectors.registry import connector_registry
from app.core.security import hash_token
from app.database.session import get_db
from app.models.agents import AgentRegistration
from app.models.identity import InternalUser
from app.permissions.dependencies import require_permission
from app.permissions.isolation import assert_system_access, get_assigned_engagement_ids, is_global_org_role

router = APIRouter(prefix="/api/v1", tags=["agents-connectors"])


class AgentEnrollRequest(BaseModel):
    system_id: uuid.UUID
    os_type: Literal["windows", "linux"]
    hostname: str = Field(min_length=1, max_length=255)
    agent_version: str = "0.1.0"
    capabilities: list[str] = Field(default_factory=list)


@router.get("/connectors/catalog")
def get_connector_catalog(_: InternalUser = Depends(require_permission("systems.read"))) -> dict[str, Any]:
    return {"connectors": connector_registry.list_types()}


@router.get("/agents")
def list_agents(
    system_id: uuid.UUID | None = None,
    user: InternalUser = Depends(require_permission("systems.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = select(AgentRegistration)
    if system_id:
        assert_system_access(db, user, system_id)
        stmt = stmt.where(AgentRegistration.system_id == system_id)
    elif not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        stmt = stmt.where(AgentRegistration.engagement_id.in_(eng_ids))
    rows = db.scalars(stmt.order_by(AgentRegistration.created_at.desc())).all()
    return [
        {
            "id": str(a.id),
            "system_id": str(a.system_id),
            "os_type": a.os_type,
            "hostname": a.hostname,
            "agent_version": a.agent_version,
            "status": a.status,
            "last_heartbeat_at": a.last_heartbeat_at.isoformat() if a.last_heartbeat_at else None,
            "created_at": a.created_at.isoformat(),
        }
        for a in rows
    ]


@router.post("/agents/enroll", status_code=status.HTTP_201_CREATED)
def enroll_agent(
    payload: AgentEnrollRequest,
    user: InternalUser = Depends(require_permission("systems.connect")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, payload.system_id)
    raw_token = secrets.token_urlsafe(32)
    agent = AgentRegistration(
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        system_id=system.id,
        os_type=payload.os_type,
        hostname=payload.hostname,
        agent_version=payload.agent_version,
        capabilities=payload.capabilities,
        token_hash=hash_token(raw_token),
    )
    db.add(agent)
    db.commit()
    db.refresh(agent)
    return {"agent_id": str(agent.id), "os_type": agent.os_type, "status": agent.status, "agent_token": raw_token}


@router.post("/agents/{agent_id}/heartbeat")
def agent_heartbeat(
    agent_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    agent = db.get(AgentRegistration, agent_id)
    if not agent:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")
    assert_system_access(db, user, agent.system_id)
    if agent.status == "revoked":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Agent has been revoked")
    agent.last_heartbeat_at = datetime.now(timezone.utc)
    db.commit()
    return {"agent_id": str(agent.id), "status": agent.status, "last_heartbeat_at": agent.last_heartbeat_at.isoformat()}


@router.post("/agents/{agent_id}/revoke")
def revoke_agent(
    agent_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("systems.connect")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    agent = db.get(AgentRegistration, agent_id)
    if not agent:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")
    assert_system_access(db, user, agent.system_id)
    agent.status = "revoked"
    agent.revoked_at = datetime.now(timezone.utc)
    db.commit()
    return {"agent_id": str(agent.id), "status": agent.status}
