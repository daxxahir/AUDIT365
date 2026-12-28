from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from html.parser import HTMLParser
from typing import Any
from urllib.parse import quote

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config.settings import get_settings
from app.connectors.frappe import FrappeConnector, validate_outbound_url  # noqa: F401 - ensures registration
from app.connectors.zoho_bigin import obtain_zoho_access_token, resolve_zoho_urls
from app.core.security import decrypt_connector_secret
from app.database.session import SessionLocal, get_db
from app.engines.event_engine import ingest_events
from app.models.discovery import DiscoveredObject, DiscoveryJob
from app.models.identity import InternalUser
from app.models.organization import ConnectedSystem, Connector, ConnectorCredential
from app.permissions.dependencies import require_permission
from app.permissions.isolation import assert_system_access
from app.schemas.events import EventIngestItem

router = APIRouter(prefix="/api/v1", tags=["discovery-frappe"])


class FrappeDiscoveryInput(BaseModel):
    connector_id: uuid.UUID | None = None
    completeness: str = Field(default="complete", pattern="^(complete|partial|failed)$")
    apps: dict[str, Any] = Field(default_factory=dict)
    doctypes: list[dict[str, Any]] = Field(default_factory=list)
    fields: list[dict[str, Any]] = Field(default_factory=list)
    custom_fields: list[dict[str, Any]] = Field(default_factory=list)
    property_setters: list[dict[str, Any]] = Field(default_factory=list)
    workflows: list[dict[str, Any]] = Field(default_factory=list)
    roles: list[dict[str, Any]] = Field(default_factory=list)
    scripts: list[dict[str, Any]] = Field(default_factory=list)
    reports: list[dict[str, Any]] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=lambda: [
        "Document/REST discovery does not capture direct SQL operations or unlogged server code deployments."
    ])


@router.post("/discovery/frappe/{system_id}", status_code=status.HTTP_201_CREATED)
def record_frappe_discovery(
    system_id: uuid.UUID,
    payload: FrappeDiscoveryInput,
    user: InternalUser = Depends(require_permission("systems.connect")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, system_id)
    now = datetime.now(timezone.utc)
    job = DiscoveryJob(
        system_id=system.id,
        connector_id=payload.connector_id,
        status="completed" if payload.completeness == "complete" else "partial",
        completeness=payload.completeness,
        limitations=payload.limitations,
        started_at=now,
        completed_at=now,
    )
    db.add(job)
    db.flush()

    count = 0
    for app_name, meta in payload.apps.items():
        db.add(
            DiscoveredObject(
                job_id=job.id,
                system_id=system.id,
                object_type="app",
                object_key=f"app:{app_name}",
                name=app_name,
                properties=meta if isinstance(meta, dict) else {"version": str(meta)},
            )
        )
        count += 1

    category_map = [
        ("doctype", payload.doctypes, "name", None),
        ("field", payload.fields, "fieldname", "dt"),
        ("custom_field", payload.custom_fields, "name", "dt"),
        ("property_setter", payload.property_setters, "name", "doc_type"),
        ("workflow", payload.workflows, "name", "document_type"),
        ("role", payload.roles, "name", None),
        ("script", payload.scripts, "name", None),
        ("report", payload.reports, "name", "ref_doctype"),
    ]
    for obj_type, items, name_key, parent_field in category_map:
        for item in items:
            obj_name = str(item.get(name_key) or item.get("name") or item.get("fieldname") or "unknown")
            parent_val = str(item[parent_field]) if parent_field and item.get(parent_field) else None
            key = f"{obj_type}:{parent_val}:{obj_name}" if parent_val else f"{obj_type}:{obj_name}"
            db.add(
                DiscoveredObject(
                    job_id=job.id,
                    system_id=system.id,
                    object_type=obj_type,
                    object_key=key,
                    name=obj_name,
                    parent_key=parent_val,
                    properties=item,
                    source_modified_at=str(item["modified"]) if item.get("modified") else None,
                )
            )
            count += 1

    job.object_count = count
    db.commit()

    # Emit System Discovery event into Stage 4 Universal Event Engine
    ingest_events(
        db,
        system=system,
        connector_id=payload.connector_id,
        items=[
            EventIngestItem(
                event_type="frappe.discovery.completed",
                event_category="System Discovery",
                event_source="frappe_connector",
                source_event_id=f"discovery-{job.id}",
                metadata={"job_id": str(job.id), "object_count": count, "completeness": payload.completeness},
            )
        ],
    )

    return {
        "job_id": str(job.id),
        "system_id": str(system.id),
        "completeness": job.completeness,
        "object_count": count,
        "limitations": job.limitations,
    }


@router.get("/discovery/systems/{system_id}/jobs")
def list_discovery_jobs(
    system_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("systems.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    assert_system_access(db, user, system_id)
    jobs = db.scalars(select(DiscoveryJob).where(DiscoveryJob.system_id == system_id).order_by(DiscoveryJob.started_at.desc())).all()
    return [
        {
            "id": str(j.id),
            "status": j.status,
            "completeness": j.completeness,
            "object_count": j.object_count,
            "limitations": j.limitations,
            "started_at": j.started_at.isoformat(),
        }
        for j in jobs
    ]


@router.get("/discovery/systems/{system_id}/jobs/{job_id}")
def get_discovery_job_status(
    system_id: uuid.UUID,
    job_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("systems.read")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    assert_system_access(db, user, system_id)
    job = db.scalar(
        select(DiscoveryJob).where(DiscoveryJob.id == job_id, DiscoveryJob.system_id == system_id)
    )
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Discovery job not found")

    counts_rows = db.execute(
        select(DiscoveredObject.object_type, func.count(DiscoveredObject.id))
        .where(DiscoveredObject.job_id == job.id)
        .group_by(DiscoveredObject.object_type)
    ).all()
    type_counts = {str(row[0]): int(row[1]) for row in counts_rows}
    return {
        "job_id": str(job.id),
        "status": job.status,
        "completeness": job.completeness,
        "object_count": job.object_count,
        "forms_count": type_counts.get("form", 0),
        "fields_count": type_counts.get("field", 0),
        "files_count": type_counts.get("file", 0),
        "limitations": job.limitations,
        "started_at": job.started_at.isoformat(),
        "completed_at": job.completed_at.isoformat() if job.completed_at else None,
    }


@router.get("/discovery/systems/{system_id}/objects")
def list_discovered_objects(
    system_id: uuid.UUID,
    object_type: str | None = None,
    limit: int = Query(default=200, ge=1, le=1000),
    user: InternalUser = Depends(require_permission("systems.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    assert_system_access(db, user, system_id)
    stmt = select(DiscoveredObject).where(DiscoveredObject.system_id == system_id)
    if object_type:
        stmt = stmt.where(DiscoveredObject.object_type == object_type)
    rows = db.scalars(stmt.order_by(DiscoveredObject.discovered_at.desc()).limit(limit)).all()
    return [
        {
            "id": str(r.id),
            "object_type": r.object_type,
            "object_key": r.object_key,
            "name": r.name,
            "parent_key": r.parent_key,
            "properties": r.properties,
        }
        for r in rows
    ]


class _HTMLInventoryParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.forms: list[dict[str, Any]] = []
        self.fields: list[dict[str, Any]] = []
        self.files: list[dict[str, Any]] = []
        self._current_form: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        t = tag.lower()
        if t == "form":
            form_name = attr_map.get("name") or attr_map.get("id") or attr_map.get("action") or f"form_{len(self.forms) + 1}"
            self._current_form = form_name
            self.forms.append({"name": form_name, "action": attr_map.get("action", ""), "method": (attr_map.get("method") or "GET").upper()})
        elif t in ("input", "select", "textarea"):
            fname = attr_map.get("name") or attr_map.get("id") or f"{t}_{len(self.fields) + 1}"
            self.fields.append({
                "name": fname,
                "form_name": self._current_form or "page_root",
                "field_type": attr_map.get("type", t),
                "required": "required" in attr_map,
            })
        elif t in ("script", "img") and attr_map.get("src"):
            self.files.append({"name": attr_map["src"], "file_type": t, "url": attr_map["src"]})
        elif t == "link" and attr_map.get("href"):
            self.files.append({"name": attr_map["href"], "file_type": attr_map.get("rel") or "stylesheet", "url": attr_map["href"]})

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "form":
            self._current_form = None


def _trunc(value: Any, limit: int = 255) -> str:
    text = str(value or "")
    return text[:limit]


async def _fetch_all_frappe_pages_async(
    aclient: httpx.AsyncClient,
    endpoint: str,
    fields_json: str,
    page_size: int = 1000,
    max_items: int = 20000,
) -> tuple[list[dict[str, Any]], str | None]:
    rows: list[dict[str, Any]] = []
    start = 0
    while len(rows) < max_items:
        resp = await aclient.get(
            endpoint,
            params={"fields": fields_json, "limit_start": start, "limit_page_length": page_size},
        )
        if resp.status_code != 200:
            return rows, f"{endpoint} returned HTTP {resp.status_code}"
        batch = resp.json().get("data", [])
        if not batch:
            break
        rows.extend(batch)
        if len(batch) < page_size:
            break
        start += page_size
    return rows, None


async def _fetch_doctype_fields_with_client(
    aclient: httpx.AsyncClient,
    doctype_names: list[str],
) -> list[dict[str, Any]]:
    sem = asyncio.Semaphore(20)
    results: list[dict[str, Any]] = []

    async def _one(dt_name: str) -> None:
        async with sem:
            try:
                r = await aclient.get(f"/api/resource/DocType/{quote(dt_name, safe='')}")
                if r.status_code != 200:
                    return
                doc = r.json().get("data", {})
                for fld in doc.get("fields", []):
                    results.append({
                        "name": fld.get("fieldname") or fld.get("name"),
                        "label": fld.get("label"),
                        "form_name": dt_name,
                        "field_type": fld.get("fieldtype"),
                        "is_custom": False,
                        "added_by": fld.get("owner") or doc.get("owner"),
                        "changed_by": fld.get("modified_by") or doc.get("modified_by"),
                        "modified": fld.get("modified") or doc.get("modified"),
                    })
            except Exception:
                return

    await asyncio.gather(*(_one(name) for name in doctype_names))
    return results


async def _discover_frappe_inventory_async(
    clean_url: str,
    headers: dict[str, str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], list[str]]:
    forms: list[dict[str, Any]] = []
    fields: list[dict[str, Any]] = []
    files: list[dict[str, Any]] = []
    warnings: list[str] = []

    async with httpx.AsyncClient(base_url=clean_url, headers=headers, timeout=30.0, follow_redirects=True) as aclient:
        (dt_rows, dt_warn), (cf_rows, cf_warn), (df_rows, _), (file_rows, file_warn) = await asyncio.gather(
            _fetch_all_frappe_pages_async(
                aclient,
                "/api/resource/DocType",
                '["name","module","owner","modified_by","modified","creation"]',
            ),
            _fetch_all_frappe_pages_async(
                aclient,
                "/api/resource/Custom Field",
                '["name","dt","fieldname","label","fieldtype","owner","modified_by","modified"]',
            ),
            _fetch_all_frappe_pages_async(
                aclient,
                "/api/resource/DocField",
                '["name","parent","fieldname","label","fieldtype","owner","modified_by","modified"]',
            ),
            _fetch_all_frappe_pages_async(
                aclient,
                "/api/resource/File",
                '["name","file_name","file_url","file_size","attached_to_doctype","attached_to_name","owner","modified_by","modified"]',
            ),
        )

        for warn in (dt_warn, cf_warn, file_warn):
            if warn:
                warnings.append(warn)

        for d in dt_rows:
            forms.append({
                "name": d.get("name"),
                "module": d.get("module"),
                "added_by": d.get("owner"),
                "changed_by": d.get("modified_by"),
                "modified": d.get("modified"),
            })

        for cf in cf_rows:
            fields.append({
                "name": cf.get("fieldname") or cf.get("name"),
                "label": cf.get("label"),
                "form_name": cf.get("dt"),
                "field_type": cf.get("fieldtype"),
                "is_custom": True,
                "added_by": cf.get("owner"),
                "changed_by": cf.get("modified_by"),
                "modified": cf.get("modified"),
            })

        if df_rows:
            for df in df_rows:
                fields.append({
                    "name": df.get("fieldname") or df.get("name"),
                    "label": df.get("label"),
                    "form_name": df.get("parent"),
                    "field_type": df.get("fieldtype"),
                    "is_custom": False,
                    "added_by": df.get("owner"),
                    "changed_by": df.get("modified_by"),
                    "modified": df.get("modified"),
                })
        elif forms:
            dt_names = [str(f["name"]) for f in forms if f.get("name")]
            fields.extend(await _fetch_doctype_fields_with_client(aclient, dt_names))

        for f in file_rows:
            files.append({
                "name": f.get("file_name") or f.get("name"),
                "url": f.get("file_url"),
                "size": f.get("file_size"),
                "attached_to": f"{f.get('attached_to_doctype') or ''} {f.get('attached_to_name') or ''}".strip() or "-",
                "added_by": f.get("owner"),
                "changed_by": f.get("modified_by"),
                "modified": f.get("modified"),
            })

    return forms, fields, files, warnings


def _execute_inventory_discovery(
    db: Session,
    *,
    job: DiscoveryJob,
    system: ConnectedSystem,
    connector: Connector,
    clean_url: str,
    headers: dict[str, str],
) -> dict[str, Any]:
    forms: list[dict[str, Any]] = []
    fields: list[dict[str, Any]] = []
    files: list[dict[str, Any]] = []
    limitations: list[str] = []
    warnings: list[str] = []

    if connector.connector_type == "frappe":
        forms, fields, files, frappe_warnings = asyncio.run(_discover_frappe_inventory_async(clean_url, headers))
        warnings.extend(frappe_warnings)
        limitations.append("Frappe REST discovery paginated across all accessible DocTypes, Fields, Custom Fields, and File records.")
    else:
        with httpx.Client(base_url=clean_url, headers=headers, timeout=20.0, follow_redirects=True) as client:
            if connector.connector_type == "zoho_bigin":
                mod_resp = client.get("/bigin/v2/settings/modules")
                if mod_resp.status_code != 200:
                    err_detail = ""
                    try:
                        err_json = mod_resp.json()
                        err_detail = f" ({err_json.get('code')}: {err_json.get('message')})"
                    except Exception:
                        pass
                    warnings.append(
                        f"Zoho Bigin modules endpoint returned HTTP {mod_resp.status_code}{err_detail}. "
                        "Ensure Self-Client code includes ZohoBigin.settings.ALL (or ZohoBigin.settings.modules.READ,ZohoBigin.settings.fields.READ)."
                    )
                    mod_rows: list[dict[str, Any]] = []
                else:
                    mod_rows = mod_resp.json().get("modules", []) if mod_resp.content else []

                api_modules: list[str] = []
                for mod in mod_rows:
                    api_name = mod.get("api_name") or mod.get("module_name")
                    if not api_name:
                        continue
                    mod_by = mod.get("modified_by") or {}
                    forms.append({
                        "name": api_name,
                        "module": mod.get("plural_label") or mod.get("module_name") or "Zoho Bigin",
                        "added_by": mod_by.get("name") if isinstance(mod_by, dict) else None,
                        "changed_by": mod_by.get("name") if isinstance(mod_by, dict) else None,
                        "modified": mod.get("modified_time"),
                    })
                    if mod.get("api_supported", True):
                        api_modules.append(str(api_name))

                for mod_name in api_modules:
                    fld_resp = client.get("/bigin/v2/settings/fields", params={"module": mod_name})
                    if fld_resp.status_code != 200:
                        warnings.append(f"Zoho Bigin fields for {mod_name} returned HTTP {fld_resp.status_code}")
                        continue
                    fld_rows = fld_resp.json().get("fields", []) if fld_resp.content else []
                    for fld in fld_rows:
                        fields.append({
                            "name": fld.get("api_name") or fld.get("field_label"),
                            "label": fld.get("field_label"),
                            "form_name": mod_name,
                            "field_type": fld.get("data_type"),
                            "is_custom": bool(fld.get("custom_field", False)),
                            "added_by": None,
                            "changed_by": None,
                            "modified": fld.get("modified_time"),
                        })

                file_modules = [m for m in ("Contacts", "Accounts", "Deals", "Notes") if (not api_modules or m in api_modules)]
                for mod_name in file_modules:
                    rec_resp = client.get(
                        f"/bigin/v2/{quote(mod_name, safe='')}",
                        params={"fields": "id,Modified_Time,Created_By,Modified_By", "per_page": 20},
                    )
                    if rec_resp.status_code == 204 or rec_resp.status_code != 200:
                        continue
                    rec_rows = rec_resp.json().get("data", []) if rec_resp.content else []
                    for rec in rec_rows:
                        rec_id = rec.get("id")
                        if not rec_id:
                            continue
                        att_resp = client.get(f"/bigin/v2/{quote(mod_name, safe='')}/{quote(str(rec_id), safe='')}/Attachments")
                        if att_resp.status_code != 200 or not att_resp.content:
                            continue
                        for att in att_resp.json().get("data", []):
                            owner = att.get("Owner") or att.get("Created_By") or {}
                            mod_by = att.get("Modified_By") or owner
                            files.append({
                                "name": att.get("File_Name") or att.get("id"),
                                "url": att.get("$link_url") or att.get("id"),
                                "size": att.get("Size"),
                                "attached_to": f"{mod_name} {rec_id}",
                                "added_by": owner.get("name") if isinstance(owner, dict) else None,
                                "changed_by": mod_by.get("name") if isinstance(mod_by, dict) else None,
                                "modified": att.get("Modified_Time") or att.get("Created_Time"),
                            })

                limitations.append("Zoho Bigin REST discovery inspected accessible modules (forms/doctypes), module fields, and attachments on recent core module records.")
            else:
                resp = client.get("/")
                parser = _HTMLInventoryParser()
                parser.feed(resp.text)
                forms = parser.forms
                fields = parser.fields
                files = parser.files
                limitations.append("External HTML scan only; who added or changed items is unknown without backend/API/agent access.")

    completed_at = datetime.now(timezone.utc)
    job.status = "completed" if not warnings else "partial"
    job.completeness = "complete" if not warnings else "partial"
    job.object_count = len(forms) + len(fields) + len(files)
    job.limitations = limitations + warnings
    job.completed_at = completed_at
    db.flush()

    object_mappings: list[dict[str, Any]] = []
    for f_item in forms:
        object_mappings.append({
            "id": uuid.uuid4(),
            "job_id": job.id,
            "system_id": system.id,
            "object_type": "form",
            "object_key": _trunc(f"form:{f_item['name']}"),
            "name": _trunc(f_item["name"]),
            "parent_key": None,
            "properties": f_item,
            "source_modified_at": _trunc(f_item.get("modified"), 64) if f_item.get("modified") else None,
            "discovered_at": completed_at,
        })
    for fld in fields:
        object_mappings.append({
            "id": uuid.uuid4(),
            "job_id": job.id,
            "system_id": system.id,
            "object_type": "field",
            "object_key": _trunc(f"field:{fld.get('form_name')}:{fld['name']}"),
            "name": _trunc(fld["name"]),
            "parent_key": _trunc(fld.get("form_name")) if fld.get("form_name") else None,
            "properties": fld,
            "source_modified_at": _trunc(fld.get("modified"), 64) if fld.get("modified") else None,
            "discovered_at": completed_at,
        })
    for fl in files:
        object_mappings.append({
            "id": uuid.uuid4(),
            "job_id": job.id,
            "system_id": system.id,
            "object_type": "file",
            "object_key": _trunc(f"file:{fl['name']}"),
            "name": _trunc(fl["name"]),
            "parent_key": _trunc(fl.get("attached_to")) if fl.get("attached_to") else None,
            "properties": fl,
            "source_modified_at": _trunc(fl.get("modified"), 64) if fl.get("modified") else None,
            "discovered_at": completed_at,
        })

    if object_mappings:
        db.bulk_insert_mappings(DiscoveredObject, object_mappings)
    db.commit()

    ingest_events(
        db,
        system=system,
        connector_id=connector.id,
        items=[
            EventIngestItem(
                event_type="system.inventory.discovered",
                event_category="System Discovery",
                event_source=f"{connector.connector_type}_inventory_discovery",
                component_type="system",
                component_name=system.name,
                source_event_id=f"inv-{job.id}",
                metadata={"forms": len(forms), "fields": len(fields), "files": len(files), "warnings": warnings},
            )
        ],
    )

    return {
        "job_id": str(job.id),
        "forms_count": len(forms),
        "fields_count": len(fields),
        "files_count": len(files),
        "limitations": job.limitations,
    }


def _run_inventory_discovery_bg(
    job_id: uuid.UUID,
    system_id: uuid.UUID,
    connector_id: uuid.UUID,
    clean_url: str,
    headers: dict[str, str],
) -> None:
    with SessionLocal() as db:
        job = db.scalar(select(DiscoveryJob).where(DiscoveryJob.id == job_id))
        system = db.scalar(select(ConnectedSystem).where(ConnectedSystem.id == system_id))
        connector = db.scalar(select(Connector).where(Connector.id == connector_id))
        if not job or not system or not connector:
            return
        try:
            _execute_inventory_discovery(
                db,
                job=job,
                system=system,
                connector=connector,
                clean_url=clean_url,
                headers=headers,
            )
        except Exception as exc:
            db.rollback()
            job = db.scalar(select(DiscoveryJob).where(DiscoveryJob.id == job_id))
            if job:
                job.status = "failed"
                job.completeness = "failed"
                job.limitations = [f"Failed to reach {clean_url}: {exc}" if isinstance(exc, httpx.HTTPError) else str(exc)]
                job.completed_at = datetime.now(timezone.utc)
                db.commit()


@router.post("/systems/{system_id}/discover-inventory")
def discover_system_inventory(
    system_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    background: bool = Query(default=False),
    user: InternalUser = Depends(require_permission("systems.connect")),
    db: Session = Depends(get_db),
) -> Any:
    system = assert_system_access(db, user, system_id)
    connector = db.scalar(
        select(Connector).where(Connector.system_id == system.id).order_by(Connector.created_at.desc()).limit(1)
    )
    if not connector:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No connector configured for this system")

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
            headers["Authorization"] = f"token {raw_secret}" if ":" in raw_secret else f"Bearer {raw_secret}"

    started_at = datetime.now(timezone.utc)
    job = DiscoveryJob(
        system_id=system.id,
        connector_id=connector.id,
        status="running",
        completeness="running",
        object_count=0,
        limitations=[],
        started_at=started_at,
        completed_at=None,
    )
    db.add(job)
    db.commit()

    if background:
        background_tasks.add_task(
            _run_inventory_discovery_bg,
            job.id,
            system.id,
            connector.id,
            clean_url,
            headers,
        )
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={"job_id": str(job.id), "status": "running"},
        )

    try:
        return _execute_inventory_discovery(
            db,
            job=job,
            system=system,
            connector=connector,
            clean_url=clean_url,
            headers=headers,
        )
    except httpx.HTTPError as exc:
        db.rollback()
        job = db.scalar(select(DiscoveryJob).where(DiscoveryJob.id == job.id))
        if job:
            job.status = "failed"
            job.completeness = "failed"
            job.limitations = [f"Failed to reach {clean_url}: {exc}"]
            job.completed_at = datetime.now(timezone.utc)
            db.commit()
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"Failed to reach {clean_url}: {exc}")


@router.get("/systems/{system_id}/inventory-summary")
def get_system_inventory_summary(
    system_id: uuid.UUID,
    counts_only: bool = Query(default=False),
    object_type: str | None = Query(default=None),
    user: InternalUser = Depends(require_permission("systems.read")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    assert_system_access(db, user, system_id)
    latest_job = db.scalar(
        select(DiscoveryJob).where(DiscoveryJob.system_id == system_id).order_by(DiscoveryJob.started_at.desc()).limit(1)
    )
    if not latest_job:
        return {
            "forms": [],
            "fields": [],
            "files": [],
            "forms_count": 0,
            "fields_count": 0,
            "files_count": 0,
            "limitations": [],
        }

    count_rows = db.execute(
        select(DiscoveredObject.object_type, func.count())
        .where(DiscoveredObject.job_id == latest_job.id)
        .group_by(DiscoveredObject.object_type)
    ).all()
    type_counts = {str(r[0]): int(r[1]) for r in count_rows}

    if counts_only:
        return {
            "job_id": str(latest_job.id),
            "discovered_at": latest_job.started_at.isoformat(),
            "limitations": latest_job.limitations,
            "forms_count": type_counts.get("form", 0),
            "fields_count": type_counts.get("field", 0),
            "files_count": type_counts.get("file", 0),
            "forms": [],
            "fields": [],
            "files": [],
        }

    stmt = select(DiscoveredObject).where(DiscoveredObject.job_id == latest_job.id)
    if object_type:
        stmt = stmt.where(DiscoveredObject.object_type == object_type)
    objs = db.scalars(stmt).all()
    return {
        "job_id": str(latest_job.id),
        "discovered_at": latest_job.started_at.isoformat(),
        "limitations": latest_job.limitations,
        "forms_count": type_counts.get("form", 0),
        "fields_count": type_counts.get("field", 0),
        "files_count": type_counts.get("file", 0),
        "forms": [o.properties for o in objs if o.object_type == "form"],
        "fields": [o.properties for o in objs if o.object_type == "field"],
        "files": [o.properties for o in objs if o.object_type == "file"],
    }
