from __future__ import annotations

import base64
import hashlib
import json
import uuid
from datetime import datetime, timezone

from typing import Any

import httpx
from cryptography.fernet import Fernet
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config.settings import get_settings
from app.connectors.frappe import validate_outbound_url
from app.connectors.zoho_bigin import (
    DEFAULT_BIGIN_MODULES,
    obtain_zoho_access_token,
    parse_zoho_dt,
    resolve_zoho_urls,
)
from app.core.security import decrypt_connector_secret, encrypt_connector_secret
from app.database.session import get_db
from app.engines.event_engine import ingest_events
from app.models.events import AuditEvent, CollectionCheckpoint
from app.models.governance import LegalHold
from app.models.identity import InternalUser
from app.models.organization import (
    AuditEngagement,
    ConnectedSystem,
    Connector,
    ConnectorCredential,
    SystemEnvironment,
)
from app.permissions.dependencies import record_access_log, require_permission
from app.permissions.isolation import (
    assert_client_access,
    assert_engagement_access,
    assert_system_access,
    get_assigned_engagement_ids,
    is_global_org_role,
)
from app.schemas.events import EventIngestItem, PropertyChangeInput
from app.schemas.organization import (
    ConnectorCreateRequest,
    ConnectorOut,
    EnvironmentCreateRequest,
    EnvironmentOut,
    SystemCreateRequest,
    SystemOut,
)

router = APIRouter(prefix="/api/v1", tags=["systems-connectors"])


def _fernet() -> Fernet:
    raw_key = get_settings().jwt_secret_key.encode("utf-8")
    derived = base64.urlsafe_b64encode(hashlib.sha256(raw_key).digest())
    return Fernet(derived)


@router.get("/systems", response_model=list[SystemOut])
def list_systems(
    client_id: uuid.UUID | None = None,
    user: InternalUser = Depends(require_permission("systems.read")),
    db: Session = Depends(get_db),
) -> list[SystemOut]:
    if client_id:
        assert_client_access(db, user, client_id)
    if is_global_org_role(db, user):
        stmt = select(ConnectedSystem)
    else:
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        stmt = select(ConnectedSystem).where(ConnectedSystem.engagement_id.in_(eng_ids))
    if client_id:
        stmt = stmt.where(ConnectedSystem.client_id == client_id)
    rows = db.scalars(stmt.order_by(ConnectedSystem.created_at.desc())).all()
    return [
        SystemOut(
            id=s.id,
            client_id=s.client_id,
            engagement_id=s.engagement_id,
            name=s.name,
            system_type=s.system_type,
            hosting_model=s.hosting_model,
            status=s.status,
            created_at=s.created_at,
        )
        for s in rows
    ]


@router.get("/systems/{system_id}", response_model=SystemOut)
def get_system(
    system_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("systems.read")),
    db: Session = Depends(get_db),
) -> SystemOut:
    system = assert_system_access(db, user, system_id)
    return SystemOut(
        id=system.id,
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        name=system.name,
        system_type=system.system_type,
        hosting_model=system.hosting_model,
        status=system.status,
        created_at=system.created_at,
    )


@router.delete("/systems/{system_id}")
def delete_system(
    system_id: uuid.UUID,
    request: Request,
    user: InternalUser = Depends(require_permission("systems.update")),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    system = assert_system_access(db, user, system_id)
    if db.scalar(select(LegalHold.id).where(LegalHold.client_id == system.client_id, LegalHold.active.is_(True))):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Cannot delete system under active legal hold")
    db.delete(system)
    db.commit()
    record_access_log(db, action="systems.delete", status_val="success", user_id=user.id, actor_email=user.email, resource_type="connected_system", resource_id=str(system_id), request=request)
    return {"deleted": True}


@router.post("/systems", response_model=SystemOut, status_code=status.HTTP_201_CREATED)
def register_system(
    payload: SystemCreateRequest,
    request: Request,
    user: InternalUser = Depends(require_permission("systems.create")),
    db: Session = Depends(get_db),
) -> SystemOut:
    assert_client_access(db, user, payload.client_id)
    engagement_id = payload.engagement_id
    if engagement_id is not None:
        eng = assert_engagement_access(db, user, engagement_id)
        if eng.client_id != payload.client_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Engagement does not belong to specified client")
    else:
        eng = db.scalar(
            select(AuditEngagement)
            .where(AuditEngagement.client_id == payload.client_id)
            .order_by(AuditEngagement.created_at.desc())
            .limit(1)
        )
        if not eng:
            eng = AuditEngagement(
                client_id=payload.client_id,
                title="Continuous Monitoring",
                engagement_type="continuous",
                status="active",
                created_by_id=user.id,
            )
            db.add(eng)
            db.flush()
        engagement_id = eng.id

    data = payload.model_dump()
    data["engagement_id"] = engagement_id
    system = ConnectedSystem(**data)
    db.add(system)
    db.commit()
    db.refresh(system)
    record_access_log(db, action="systems.register", status_val="success", user_id=user.id, actor_email=user.email, resource_type="connected_system", resource_id=str(system.id), request=request)
    return SystemOut(
        id=system.id,
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        name=system.name,
        system_type=system.system_type,
        hosting_model=system.hosting_model,
        status=system.status,
        created_at=system.created_at,
    )


@router.post("/systems/{system_id}/environments", response_model=EnvironmentOut, status_code=status.HTTP_201_CREATED)
def add_environment(
    system_id: uuid.UUID,
    payload: EnvironmentCreateRequest,
    user: InternalUser = Depends(require_permission("systems.update")),
    db: Session = Depends(get_db),
) -> EnvironmentOut:
    assert_system_access(db, user, system_id)
    env = SystemEnvironment(system_id=system_id, **payload.model_dump())
    db.add(env)
    db.commit()
    db.refresh(env)
    return EnvironmentOut(id=env.id, system_id=env.system_id, name=env.name, environment_type=env.environment_type, base_url=env.base_url)


@router.post("/connectors", response_model=ConnectorOut, status_code=status.HTTP_201_CREATED)
def create_connector(
    payload: ConnectorCreateRequest,
    request: Request,
    user: InternalUser = Depends(require_permission("systems.connect")),
    db: Session = Depends(get_db),
) -> ConnectorOut:
    system = assert_system_access(db, user, payload.system_id)
    connector = Connector(
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        system_id=system.id,
        environment_id=payload.environment_id,
        connector_type=payload.connector_type,
        name=payload.name,
        config=payload.config,
    )
    db.add(connector)
    db.flush()
    if payload.secret_payload:
        encrypted = encrypt_connector_secret(payload.secret_payload)
        fingerprint = hashlib.sha256(payload.secret_payload.encode("utf-8")).hexdigest()[:16]
        db.add(
            ConnectorCredential(
                connector_id=connector.id,
                credential_type="api_secret",
                encrypted_secret=encrypted,
                key_fingerprint=fingerprint,
            )
        )
    db.commit()
    db.refresh(connector)
    record_access_log(db, action="connectors.create", status_val="success", user_id=user.id, actor_email=user.email, resource_type="connector", resource_id=str(connector.id), request=request)
    return ConnectorOut(
        id=connector.id,
        client_id=connector.client_id,
        engagement_id=connector.engagement_id,
        system_id=connector.system_id,
        environment_id=connector.environment_id,
        connector_type=connector.connector_type,
        name=connector.name,
        status=connector.status,
        config=connector.config,
        created_at=connector.created_at,
    )


@router.get("/connectors", response_model=list[ConnectorOut])
def list_connectors(
    user: InternalUser = Depends(require_permission("systems.read")),
    db: Session = Depends(get_db),
) -> list[ConnectorOut]:
    if is_global_org_role(db, user):
        rows = db.scalars(select(Connector).order_by(Connector.created_at.desc())).all()
    else:
        eng_ids = get_assigned_engagement_ids(db, user.id)
        rows = db.scalars(select(Connector).where(Connector.engagement_id.in_(eng_ids)).order_by(Connector.created_at.desc())).all() if eng_ids else []
    return [
        ConnectorOut(
            id=c.id,
            client_id=c.client_id,
            engagement_id=c.engagement_id,
            system_id=c.system_id,
            environment_id=c.environment_id,
            connector_type=c.connector_type,
            name=c.name,
            status=c.status,
            config=c.config,
            created_at=c.created_at,
        )
        for c in rows
    ]


def _parse_frappe_dt(val: str | None) -> datetime | None:
    if not val:
        return None
    try:
        dt = datetime.fromisoformat(val.replace(" ", "T"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except Exception:
        return None


def _load_frappe_checkpoint(
    db: Session,
    system_id: uuid.UUID,
    connector_id: uuid.UUID,
    checkpoint_type: str,
    event_source: str,
) -> tuple[CollectionCheckpoint | None, str | None, set[str]]:
    cp = db.scalar(
        select(CollectionCheckpoint).where(
            CollectionCheckpoint.system_id == system_id,
            CollectionCheckpoint.connector_id == connector_id,
            CollectionCheckpoint.checkpoint_type == checkpoint_type,
        )
    )
    if cp and cp.cursor_value:
        names = set((cp.details or {}).get("last_names") or [])
        return cp, cp.cursor_value, names

    # Seed from already-ingested events so first incremental sync doesn't re-fetch old logs
    latest = db.scalar(
        select(AuditEvent)
        .where(
            AuditEvent.system_id == system_id,
            AuditEvent.event_source == event_source,
            AuditEvent.occurred_at.is_not(None),
        )
        .order_by(AuditEvent.occurred_at.desc(), AuditEvent.sequence_no.desc())
        .limit(1)
    )
    if not latest or not latest.occurred_at:
        return cp, None, set()

    last_creation = latest.occurred_at.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f")
    same_ts_rows = db.scalars(
        select(AuditEvent).where(
            AuditEvent.system_id == system_id,
            AuditEvent.event_source == event_source,
            AuditEvent.occurred_at == latest.occurred_at,
        )
    ).all()
    names: set[str] = set()
    for ev in same_ts_rows:
        if event_source == "frappe_version_sync":
            ver_id = (ev.event_metadata or {}).get("version_id")
            if ver_id:
                names.add(str(ver_id))
        elif ev.record_id:
            names.add(str(ev.record_id))
    return cp, last_creation, names


def _save_frappe_checkpoint(
    db: Session,
    cp: CollectionCheckpoint | None,
    system_id: uuid.UUID,
    connector_id: uuid.UUID,
    checkpoint_type: str,
    last_creation: str | None,
    last_names: set[str],
) -> None:
    if not last_creation:
        return
    if not cp:
        cp = CollectionCheckpoint(
            system_id=system_id,
            connector_id=connector_id,
            checkpoint_type=checkpoint_type,
        )
        db.add(cp)
    cp.cursor_value = last_creation
    cp.source_timestamp = _parse_frappe_dt(last_creation)
    cp.details = {"last_creation": last_creation, "last_names": sorted(last_names)}
    cp.updated_at = datetime.now(timezone.utc)


def _fetch_frappe_incremental(
    client: httpx.Client,
    endpoint: str,
    doctype: str,
    fields_json: str,
    last_creation: str | None,
    last_names: set[str],
    page_size: int = 500,
) -> tuple[list[dict[str, Any]], str | None, set[str], str | None]:
    rows: list[dict[str, Any]] = []
    start = 0
    max_creation = last_creation
    max_names: set[str] = set(last_names)
    while True:
        params: dict[str, Any] = {
            "fields": fields_json,
            "order_by": "creation asc, name asc",
            "limit_start": start,
            "limit_page_length": page_size,
        }
        if last_creation:
            params["filters"] = json.dumps([[doctype, "creation", ">=", last_creation]])
        resp = client.get(endpoint, params=params)
        if resp.status_code != 200:
            return rows, max_creation, max_names, f"{doctype} API returned HTTP {resp.status_code}"
        batch = resp.json().get("data", [])
        if not batch:
            break
        for row in batch:
            row_name = row.get("name")
            row_creation = row.get("creation")
            if last_creation and row_creation == last_creation and row_name in last_names:
                continue
            rows.append(row)
            if row_creation:
                if not max_creation or row_creation > max_creation:
                    max_creation = row_creation
                    max_names = {row_name} if row_name else set()
                elif row_creation == max_creation and row_name:
                    max_names.add(row_name)
        if len(batch) < page_size:
            break
        start += page_size
    return rows, max_creation, max_names, None


@router.post("/systems/{system_id}/sync")
def sync_system_logs(
    system_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("audit_events.ingest")),
    db: Session = Depends(get_db),
) -> dict:
    system = assert_system_access(db, user, system_id)
    connector = db.scalar(
        select(Connector)
        .where(Connector.system_id == system.id)
        .order_by(Connector.created_at.desc())
        .limit(1)
    )
    if not connector:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No connector configured for this system")

    if connector.connector_type not in ("frappe", "rest_api", "zoho_bigin"):
        return {"synced": 0, "duplicates": 0, "message": f"Live pull is currently implemented for 'frappe', 'rest_api', and 'zoho_bigin'; '{connector.connector_type}' uses push/agent ingestion."}

    cred = db.scalar(
        select(ConnectorCredential)
        .where(ConnectorCredential.connector_id == connector.id, ConnectorCredential.revoked_at.is_(None))
        .order_by(ConnectorCredential.created_at.desc())
        .limit(1)
    )
    headers = {"Accept": "application/json"}
    raw_secret = decrypt_connector_secret(cred.encrypted_secret) if cred else None

    if connector.connector_type == "zoho_bigin":
        try:
            accounts_url, clean_url = resolve_zoho_urls(connector.config)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
        token, token_err = obtain_zoho_access_token(db, connector, cred, raw_secret, accounts_url)
        if token_err or not token:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=token_err or "Zoho authentication failed")
        headers["Authorization"] = f"Zoho-oauthtoken {token}"
    else:
        base_url = (connector.config or {}).get("base_url")
        if not base_url:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Connector is missing base_url")

        try:
            clean_url = validate_outbound_url(base_url, allow_private=bool((connector.config or {}).get("allow_private_network", False)))
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

        if raw_secret:
            if ":" in raw_secret:
                headers["Authorization"] = f"token {raw_secret}"
            else:
                headers["Authorization"] = f"Bearer {raw_secret}"

    items: list[EventIngestItem] = []
    warnings: list[str] = []

    try:
        with httpx.Client(base_url=clean_url, headers=headers, timeout=20.0, follow_redirects=True) as client:
            if connector.connector_type == "zoho_bigin":
                zoho_cp = db.scalar(
                    select(CollectionCheckpoint).where(
                        CollectionCheckpoint.system_id == system.id,
                        CollectionCheckpoint.connector_id == connector.id,
                        CollectionCheckpoint.checkpoint_type == "zoho_bigin_sync",
                    )
                )
                last_mod_str = zoho_cp.cursor_value if zoho_cp else None
                req_headers = {"If-Modified-Since": last_mod_str} if last_mod_str else {}
                max_mod_dt = parse_zoho_dt(last_mod_str)

                for mod_name in DEFAULT_BIGIN_MODULES:
                    resp = client.get(
                        f"/bigin/v2/{mod_name}",
                        params={"fields": "id,Modified_Time,Created_Time,Created_By,Modified_By", "per_page": 200},
                        headers=req_headers,
                    )
                    if resp.status_code == 204:
                        continue
                    if resp.status_code != 200:
                        warnings.append(f"Zoho Bigin {mod_name} returned HTTP {resp.status_code}")
                        continue
                    for rec in resp.json().get("data", []) if resp.content else []:
                        rec_id = rec.get("id")
                        mod_time_str = rec.get("Modified_Time") or rec.get("Created_Time")
                        mod_dt = parse_zoho_dt(mod_time_str)
                        if mod_dt and (max_mod_dt is None or mod_dt > max_mod_dt):
                            max_mod_dt = mod_dt
                        actor = rec.get("Modified_By") or rec.get("Created_By") or {}
                        actor_name = actor.get("name") if isinstance(actor, dict) else None
                        actor_email = actor.get("email") if isinstance(actor, dict) else None
                        items.append(
                            EventIngestItem(
                                event_type=f"zoho_bigin.{mod_name.lower()}.record_change",
                                event_category="Application Activity",
                                event_source="zoho_bigin_sync",
                                actor_id=str(actor.get("id")) if isinstance(actor, dict) and actor.get("id") else actor_email,
                                actor_name=actor_name,
                                actor_email=actor_email,
                                actor_type="known" if (actor_name or actor_email) else "unknown",
                                component_type="Zoho Bigin Module",
                                component_name=mod_name,
                                record_id=str(rec_id) if rec_id else None,
                                new_value=mod_time_str,
                                source_event_id=f"zoho-{mod_name}-{rec_id}-{mod_time_str or 'na'}",
                                occurred_at=mod_dt,
                                metadata={"module": mod_name, "record_id": rec_id},
                            )
                        )
                if max_mod_dt is not None:
                    if not zoho_cp:
                        zoho_cp = CollectionCheckpoint(
                            system_id=system.id,
                            connector_id=connector.id,
                            checkpoint_type="zoho_bigin_sync",
                        )
                        db.add(zoho_cp)
                    zoho_cp.cursor_value = max_mod_dt.isoformat()
                    zoho_cp.source_timestamp = max_mod_dt
                    zoho_cp.updated_at = datetime.now(timezone.utc)
            elif connector.connector_type == "rest_api":
                resp = client.get("/")
                body_hash = hashlib.sha256(resp.content).hexdigest()
                sec_headers = {
                    h: resp.headers.get(h)
                    for h in ("strict-transport-security", "content-security-policy", "x-frame-options", "x-content-type-options")
                }
                items.append(
                    EventIngestItem(
                        event_type="website.external_http_check",
                        event_category="API and Integration",
                        event_source="external_http_probe",
                        component_type="website",
                        component_name=clean_url,
                        property_name="page_sha256_and_headers",
                        new_value={"status_code": resp.status_code, "content_sha256": body_hash, "security_headers": sec_headers},
                        source_event_id=f"web-{connector.id}-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}",
                        metadata={
                            "url": str(resp.url),
                            "status_code": resp.status_code,
                            "security_headers": sec_headers,
                            "coverage_limitation": "External HTTP check only; internal logins, database, and backend activity are not visible without backend/API/agent access.",
                        },
                    )
                )
            else:
                ver_cp, ver_cursor, ver_names = _load_frappe_checkpoint(
                    db, system.id, connector.id, "frappe_version", "frappe_version_sync"
                )
                act_cp, act_cursor, act_names = _load_frappe_checkpoint(
                    db, system.id, connector.id, "frappe_activity_log", "frappe_activity_sync"
                )

                # 1. Pull Frappe Version records incrementally (field-level document changes)
                ver_rows, new_ver_cursor, new_ver_names, ver_err = _fetch_frappe_incremental(
                    client,
                    "/api/resource/Version",
                    "Version",
                    '["name","ref_doctype","docname","owner","creation","data"]',
                    ver_cursor,
                    ver_names,
                )
                if ver_err:
                    warnings.append(ver_err)
                for row in ver_rows:
                    raw_data = row.get("data")
                    parsed = json.loads(raw_data) if isinstance(raw_data, str) else (raw_data or {})
                    changed = parsed.get("changed", []) if isinstance(parsed, dict) else []
                    prop_changes = [
                        PropertyChangeInput(
                            field_name=str(c[0]),
                            property_name=str(c[0]),
                            old_value=c[1] if len(c) > 1 else None,
                            new_value=c[2] if len(c) > 2 else None,
                        )
                        for c in changed
                        if isinstance(c, list) and len(c) >= 3
                    ]
                    items.append(
                        EventIngestItem(
                            event_type="frappe.document.version_change",
                            event_category="Configuration Change" if row.get("ref_doctype") in ("DocType", "Custom Field", "Property Setter", "Workflow", "Role") else "Application Activity",
                            event_source="frappe_version_sync",
                            actor_id=row.get("owner"),
                            actor_name=row.get("owner"),
                            actor_type="known" if row.get("owner") else "unknown",
                            component_type=row.get("ref_doctype"),
                            component_name=row.get("ref_doctype"),
                            record_id=row.get("docname"),
                            property_changes=prop_changes,
                            source_event_id=f"frappe-ver-{row.get('name')}",
                            occurred_at=_parse_frappe_dt(row.get("creation")),
                            metadata={"version_id": row.get("name"), "raw_summary": parsed},
                        )
                    )

                # 2. Pull Frappe Activity Log incrementally (logins & user actions)
                act_rows, new_act_cursor, new_act_names, act_err = _fetch_frappe_incremental(
                    client,
                    "/api/resource/Activity Log",
                    "Activity Log",
                    '["name","user","operation","status","ip_address","subject","creation"]',
                    act_cursor,
                    act_names,
                )
                if act_err:
                    warnings.append(act_err)
                for row in act_rows:
                    op_name = (row.get("operation") or "activity").lower()
                    items.append(
                        EventIngestItem(
                            event_type=f"frappe.{op_name}",
                            event_category="Authentication and Access" if op_name in ("login", "logout") else "Application Activity",
                            event_source="frappe_activity_sync",
                            actor_id=row.get("user"),
                            actor_name=row.get("user"),
                            actor_type="known" if row.get("user") else "unknown",
                            source_ip=row.get("ip_address"),
                            component_type="Activity Log",
                            component_name=row.get("operation") or "Activity",
                            record_id=row.get("name"),
                            new_value=row.get("subject"),
                            source_event_id=f"frappe-act-{row.get('name')}",
                            occurred_at=_parse_frappe_dt(row.get("creation")),
                            metadata={"status": row.get("status"), "subject": row.get("subject")},
                        )
                    )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"Failed to reach {clean_url}: {exc}")

    items.sort(key=lambda it: it.occurred_at or datetime.min.replace(tzinfo=timezone.utc))
    accepted, duplicates, _ = ingest_events(db, system=system, connector_id=connector.id, items=items) if items else (0, 0, [])

    if connector.connector_type == "frappe":
        _save_frappe_checkpoint(db, ver_cp, system.id, connector.id, "frappe_version", new_ver_cursor, new_ver_names)
        _save_frappe_checkpoint(db, act_cp, system.id, connector.id, "frappe_activity_log", new_act_cursor, new_act_names)
        db.commit()

    return {"synced": accepted, "duplicates": duplicates, "warnings": warnings}
