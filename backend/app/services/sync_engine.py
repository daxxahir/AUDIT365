from __future__ import annotations

import hashlib
import json
import logging
import time
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.connectors.frappe import validate_outbound_url
from app.connectors.zoho_bigin import (
    DEFAULT_BIGIN_MODULES,
    obtain_zoho_access_token,
    parse_zoho_dt,
    resolve_zoho_urls,
)
from app.core.security import decrypt_connector_secret
from app.engines.event_engine import ingest_events
from app.models.events import AuditEvent, CollectionCheckpoint, CollectionError
from app.models.organization import Client, ConnectedSystem, Connector, ConnectorCredential
from app.schemas.events import EventIngestItem, PropertyChangeInput
from app.services.realtime_alerts import notify_users, resolve_alert_recipients

logger = logging.getLogger("veridox.sync_engine")

LIVE_PULL_TYPES = ("frappe", "rest_api", "zoho_bigin")
_RETRYABLE_STATUS_CODES = frozenset({429, 502, 503, 504})


def _request_with_retry(
    client: httpx.Client,
    method: str,
    url: str,
    *,
    params: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    max_retries: int = 2,
) -> httpx.Response:
    """Execute an HTTP request with bounded retry on transient timeouts, transport errors, and 429/5xx."""
    last_exc: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            if method.upper() == "GET":
                resp = client.get(url, params=params, headers=headers) if headers is not None else client.get(url, params=params)
            else:
                resp = client.request(method, url, params=params, headers=headers)
            if resp.status_code in _RETRYABLE_STATUS_CODES and attempt < max_retries:
                retry_after = resp.headers.get("Retry-After")
                delay = min(float(retry_after), 3.0) if (retry_after and retry_after.isdigit()) else 0.8 * (attempt + 1)
                time.sleep(delay)
                continue
            return resp
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            if attempt < max_retries:
                time.sleep(0.8 * (attempt + 1))
                continue
            raise
    assert last_exc is not None
    raise last_exc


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
            "limit_page_length": page_size,
            "limit_start": start,
        }
        if last_creation:
            params["filters"] = json.dumps([[doctype, "creation", ">=", last_creation]])

        resp = _request_with_retry(client, "GET", endpoint, params=params)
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


def sync_single_system(
    db: Session,
    system: ConnectedSystem,
    connector: Connector,
) -> dict[str, Any]:
    """Pull incremental audit events for a single connected system & connector."""
    if connector.connector_type not in LIVE_PULL_TYPES:
        return {
            "synced": 0,
            "duplicates": 0,
            "warnings": [],
            "message": f"Live pull is currently implemented for 'frappe', 'rest_api', and 'zoho_bigin'; '{connector.connector_type}' uses push/agent ingestion.",
        }

    cred = db.scalar(
        select(ConnectorCredential)
        .where(ConnectorCredential.connector_id == connector.id, ConnectorCredential.revoked_at.is_(None))
        .order_by(ConnectorCredential.created_at.desc())
        .limit(1)
    )
    headers = {"Accept": "application/json"}
    raw_secret = decrypt_connector_secret(cred.encrypted_secret) if cred else None

    if connector.connector_type == "zoho_bigin":
        accounts_url, clean_url = resolve_zoho_urls(connector.config)
        token, token_err = obtain_zoho_access_token(db, connector, cred, raw_secret, accounts_url)
        if token_err or not token:
            raise ValueError(token_err or "Zoho authentication failed")
        headers["Authorization"] = f"Zoho-oauthtoken {token}"
    else:
        base_url = (connector.config or {}).get("base_url")
        if not base_url:
            raise ValueError("Connector is missing base_url")
        clean_url = validate_outbound_url(
            base_url,
            allow_private=bool((connector.config or {}).get("allow_private_network", False)),
        )
        if raw_secret:
            headers["Authorization"] = f"token {raw_secret}" if ":" in raw_secret else f"Bearer {raw_secret}"

    items: list[EventIngestItem] = []
    warnings: list[str] = []
    ver_cp = act_cp = None
    new_ver_cursor = new_act_cursor = None
    new_ver_names: set[str] = set()
    new_act_names: set[str] = set()

    http_timeout = httpx.Timeout(connect=10.0, read=30.0, write=15.0, pool=10.0)
    with httpx.Client(base_url=clean_url, headers=headers, timeout=http_timeout, follow_redirects=True) as client:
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
            succeeded_modules = 0
            last_http_exc: httpx.HTTPError | None = None

            for mod_name in DEFAULT_BIGIN_MODULES:
                page = 1
                while True:
                    try:
                        resp = _request_with_retry(
                            client,
                            "GET",
                            f"/bigin/v2/{mod_name}",
                            params={
                                "fields": "id,Modified_Time,Created_Time,Created_By,Modified_By",
                                "per_page": 200,
                                "page": page,
                            },
                            headers=req_headers,
                        )
                    except httpx.HTTPError as exc:
                        last_http_exc = exc
                        warnings.append(f"Zoho Bigin {mod_name} request timed out or failed: {exc}")
                        break

                    if resp.status_code in (204, 304):
                        succeeded_modules += 1
                        break
                    if resp.status_code != 200:
                        warnings.append(f"Zoho Bigin {mod_name} returned HTTP {resp.status_code}")
                        break
                    succeeded_modules += 1
                    payload = resp.json() if resp.content else {}
                    for rec in payload.get("data", []):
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
                                actor_type="known" if (actor_name or actor_email) else "unknown",
                                component_type="Zoho Bigin Module",
                                component_name=mod_name,
                                record_id=str(rec_id) if rec_id else None,
                                new_value=mod_time_str,
                                source_event_id=f"zoho-{mod_name}-{rec_id}-{mod_time_str or 'na'}",
                                occurred_at=mod_dt,
                                metadata={"module": mod_name, "record_id": rec_id, "actor_email": actor_email},
                            )
                        )
                    info = payload.get("info") if isinstance(payload, dict) else None
                    if not isinstance(info, dict) or not info.get("more_records"):
                        break
                    page += 1
            if succeeded_modules == 0 and last_http_exc is not None:
                raise last_http_exc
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
            resp = _request_with_retry(client, "GET", "/")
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

            act_rows, new_act_cursor, new_act_names, act_err = _fetch_frappe_incremental(
                client,
                "/api/resource/Activity Log",
                "Activity Log",
                '["name","user","operation","status","subject","ip_address","creation"]',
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

    items.sort(key=lambda it: it.occurred_at or datetime.min.replace(tzinfo=timezone.utc))
    accepted, duplicates, _ = ingest_events(db, system=system, connector_id=connector.id, items=items) if items else (0, 0, [])

    if connector.connector_type == "frappe":
        _save_frappe_checkpoint(db, ver_cp, system.id, connector.id, "frappe_version", new_ver_cursor, new_ver_names)
        _save_frappe_checkpoint(db, act_cp, system.id, connector.id, "frappe_activity_log", new_act_cursor, new_act_names)
        db.commit()

    return {"synced": accepted, "duplicates": duplicates, "warnings": warnings}


def sync_all_active_systems(db: Session) -> dict[str, Any]:
    """Synchronize all active connected systems across all active clients."""
    systems = db.scalars(
        select(ConnectedSystem)
        .join(Client, Client.id == ConnectedSystem.client_id)
        .where(Client.status == "active", ConnectedSystem.status == "active")
        .order_by(ConnectedSystem.created_at.asc())
    ).all()

    total_synced = 0
    total_duplicates = 0
    systems_processed = 0
    failures: list[dict[str, str]] = []

    for system in systems:
        connector = db.scalar(
            select(Connector)
            .where(Connector.system_id == system.id)
            .order_by(Connector.created_at.desc())
            .limit(1)
        )
        if not connector or connector.connector_type not in LIVE_PULL_TYPES:
            continue

        systems_processed += 1
        try:
            res = sync_single_system(db, system, connector)
            total_synced += int(res.get("synced", 0))
            total_duplicates += int(res.get("duplicates", 0))
        except Exception as exc:
            logger.warning("Auto-sync failed for system %s (%s): %s", system.name, system.id, exc)
            failures.append({"system_id": str(system.id), "system_name": system.name, "error": str(exc)})
            db.rollback()
            db.add(
                CollectionError(
                    system_id=system.id,
                    connector_id=connector.id,
                    error_code="AUTO_SYNC_FAILED",
                    error_message=str(exc),
                    recoverable=True,
                )
            )
            db.commit()

    if failures:
        try:
            recipients = resolve_alert_recipients(db)
            notify_users(
                db,
                user_ids=recipients,
                title=f"Scheduled sync completed with {len(failures)} error(s)",
                message=f"Synced {total_synced} new event(s) across {systems_processed} system(s); failed: {', '.join(f['system_name'] for f in failures[:5])}.",
                severity="high",
                category="sync_error",
                link_url="/systems",
                metadata={"failures": failures[:10], "synced": total_synced},
            )
        except Exception:
            pass

    return {
        "systems_processed": systems_processed,
        "synced": total_synced,
        "duplicates": total_duplicates,
        "failures": failures,
    }
