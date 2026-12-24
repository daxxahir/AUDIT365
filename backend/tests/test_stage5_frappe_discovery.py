from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.connectors.frappe import validate_outbound_url
from app.connectors.registry import connector_registry
from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_stage5_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE discovered_objects, discovery_jobs, "
                "signed_integrity_checkpoints, monitoring_coverage, collection_errors, "
                "collection_checkpoints, audit_events, connector_capabilities, connector_credentials, connectors, "
                "system_environments, connected_systems, engagement_assignments, engagement_scopes, "
                "audit_engagements, client_authorizations, client_contacts, clients, "
                "audit_access_logs, refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def test_frappe_connector_registered_and_ssrf_guard() -> None:
    assert "frappe" in connector_registry.list_types()
    with pytest.raises(ValueError):
        validate_outbound_url("http://127.0.0.1:8000", allow_private=False)
    with pytest.raises(ValueError):
        validate_outbound_url("https://127.0.0.1", allow_private=False)
    assert validate_outbound_url("http://127.0.0.1:8080/", allow_private=True) == "http://127.0.0.1:8080"


def test_frappe_discovery_and_event_emission() -> None:
    client = TestClient(app)
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@veridox.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@veridox.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "FR1", "company_name": "Frappe Client"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Frappe Audit"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "engagement_id": e["id"], "name": "ERPNext-Prod", "system_type": "erp"},
    ).json()

    disc = client.post(
        f"/api/v1/discovery/frappe/{s['id']}",
        headers=hdr,
        json={
            "apps": {"frappe": {"version": "15.40.0"}, "erpnext": {"version": "15.39.0"}},
            "doctypes": [{"name": "Sales Order", "module": "Selling", "is_submittable": 1}],
            "fields": [{"dt": "Sales Order", "fieldname": "customer", "label": "Customer", "fieldtype": "Link", "reqd": 1}],
            "custom_fields": [{"name": "Sales Order-cf_audit", "dt": "Sales Order", "fieldname": "cf_audit", "reqd": 0}],
            "property_setters": [{"name": "Sales Order-customer-reqd", "doc_type": "Sales Order", "field_name": "customer", "property": "reqd", "value": "1"}],
            "workflows": [{"name": "SO Approval", "document_type": "Sales Order"}],
        },
    )
    assert disc.status_code == 201, disc.text
    body = disc.json()
    assert body["object_count"] == 7
    assert len(body["limitations"]) >= 1

    objs = client.get(f"/api/v1/discovery/systems/{s['id']}/objects?object_type=doctype", headers=hdr).json()
    assert len(objs) == 1 and objs[0]["name"] == "Sales Order"

    evs = client.get(f"/api/v1/events?system_id={s['id']}&event_category=System%20Discovery", headers=hdr).json()
    assert len(evs) == 1
    assert evs[0]["event_type"] == "frappe.discovery.completed"


def test_events_unlimited_and_incremental_frappe_sync(monkeypatch) -> None:
    import json
    from types import SimpleNamespace
    from app.api.v1 import systems as systems_api

    client = TestClient(app)
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@veridox.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@veridox.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "SYNC1", "company_name": "Sync Co"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Sync Audit"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "engagement_id": e["id"], "name": "Frappe Sync", "system_type": "erp"},
    ).json()
    conn = client.post(
        "/api/v1/connectors",
        headers=hdr,
        json={
            "client_id": c["id"],
            "engagement_id": e["id"],
            "system_id": s["id"],
            "connector_type": "frappe",
            "name": "Frappe Sync Conn",
            "config": {"base_url": "https://erp.example.com", "allow_private_network": False},
        },
    )
    assert conn.status_code == 201, conn.text

    # 1. Test unlimited /api/v1/events (> 500 events)
    batch_items = [
        {
            "event_type": "frappe.login",
            "event_category": "Authentication and Access",
            "event_source": "frappe_activity_sync",
            "actor_id": f"user{i}@example.com",
            "component_type": "Activity Log",
            "component_name": "Login",
            "record_id": f"seed-{i:04d}",
            "source_event_id": f"frappe-act-seed-{i:04d}",
            "occurred_at": f"2026-12-09T10:{i // 60:02d}:{i % 60:02d}+00:00",
        }
        for i in range(520)
    ]
    ing = client.post("/api/v1/events/ingest", headers=hdr, json={"system_id": s["id"], "events": batch_items})
    assert ing.status_code == 202, ing.text
    assert ing.json()["accepted"] == 520

    all_evs = client.get(f"/api/v1/events?system_id={s['id']}", headers=hdr).json()
    assert len(all_evs) == 520

    # 2. Test incremental Frappe sync seeded from existing events, then continuing from checkpoint
    activity_logs = [
        {"name": "seed-0519", "user": "user519@example.com", "operation": "Login", "status": "Success", "ip_address": "1.1.1.1", "subject": "Old", "creation": "2026-12-09 10:08:39.000000"},
        {"name": "new-001", "user": "new1@example.com", "operation": "Login", "status": "Success", "ip_address": "1.1.1.2", "subject": "New 1", "creation": "2026-12-09 11:00:00.000000"},
    ]
    version_logs: list[dict] = []
    seen_filters: list[tuple[str, str | None]] = []

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def get(self, url: str, params: dict | None = None):
            params = params or {}
            filt_str = params.get("filters")
            seen_filters.append((url, filt_str))
            source = version_logs if url == "/api/resource/Version" else activity_logs
            rows = list(source)
            if filt_str:
                filt = json.loads(filt_str)
                cutoff = filt[0][3]
                rows = [r for r in rows if r["creation"] >= cutoff]
            start = int(params.get("limit_start", 0))
            length = int(params.get("limit_page_length", 500))
            return SimpleNamespace(status_code=200, json=lambda: {"data": rows[start : start + length]})

    from app.services import sync_engine

    monkeypatch.setattr(sync_engine, "validate_outbound_url", lambda url, allow_private=False: url.rstrip("/"))
    monkeypatch.setattr(sync_engine.httpx, "Client", FakeClient)

    # First sync: seeded from seed-0519 (10:08:39), skips seed-0519, ingests only new-001
    sync1 = client.post(f"/api/v1/systems/{s['id']}/sync", headers=hdr)
    assert sync1.status_code == 200, sync1.text
    assert sync1.json()["synced"] == 1, sync1.json()
    assert sync1.json()["duplicates"] == 0

    # Second sync with no new logs: should fetch 0 new and 0 duplicates
    sync2 = client.post(f"/api/v1/systems/{s['id']}/sync", headers=hdr)
    assert sync2.status_code == 200, sync2.text
    assert sync2.json()["synced"] == 0
    assert sync2.json()["duplicates"] == 0

    # Third sync after a new login in Frappe: continues from 11:00:00, ingests only new-002
    activity_logs.append(
        {"name": "new-002", "user": "new2@example.com", "operation": "Login", "status": "Success", "ip_address": "1.1.1.3", "subject": "New 2", "creation": "2026-12-09 12:00:00.000000"}
    )
    sync3 = client.post(f"/api/v1/systems/{s['id']}/sync", headers=hdr)
    assert sync3.status_code == 200, sync3.text
    assert sync3.json()["synced"] == 1
    assert sync3.json()["duplicates"] == 0

    all_evs_after = client.get(f"/api/v1/events?system_id={s['id']}", headers=hdr).json()
    assert len(all_evs_after) == 522


def test_discover_inventory_handles_long_names_and_bulk_inserts(monkeypatch) -> None:
    from types import SimpleNamespace
    from app.api.v1 import discovery as discovery_api

    client = TestClient(app)
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@veridox.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@veridox.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "DISC1", "company_name": "Discovery Co"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Discovery Audit"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "engagement_id": e["id"], "name": "Frappe Inv", "system_type": "erp"},
    ).json()
    conn = client.post(
        "/api/v1/connectors",
        headers=hdr,
        json={
            "client_id": c["id"],
            "engagement_id": e["id"],
            "system_id": s["id"],
            "connector_type": "frappe",
            "name": "Frappe Inv Conn",
            "config": {"base_url": "https://erp.example.com", "allow_private_network": False},
        },
    )
    assert conn.status_code == 201, conn.text

    long_file_name = "very_long_file_" + ("x" * 300) + ".pdf"
    long_attached = "DOC-" + ("y" * 300)

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url: str, params: dict | None = None):
            params = params or {}
            start = int(params.get("limit_start", 0))
            if start > 0:
                return SimpleNamespace(status_code=200, json=lambda: {"data": []})
            if url == "/api/resource/DocType":
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"data": [{"name": "Sales Invoice", "module": "Accounts", "owner": "Administrator", "modified_by": "Administrator", "modified": "2026-12-24 10:00:00"}]},
                )
            if url == "/api/resource/Custom Field":
                return SimpleNamespace(status_code=200, json=lambda: {"data": []})
            if url == "/api/resource/DocField":
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"data": [{"name": "df-1", "parent": "Sales Invoice", "fieldname": "grand_total", "label": "Grand Total", "fieldtype": "Currency", "owner": "Administrator", "modified_by": "Administrator", "modified": "2026-12-24 10:00:00"}]},
                )
            if url == "/api/resource/File":
                return SimpleNamespace(
                    status_code=200,
                    json=lambda: {"data": [{"name": "file-1", "file_name": long_file_name, "file_url": "/files/long.pdf", "file_size": 1024, "attached_to_doctype": "Sales Invoice", "attached_to_name": long_attached, "owner": "Administrator", "modified_by": "Administrator", "modified": "2026-12-24 10:00:00"}]},
                )
            return SimpleNamespace(status_code=200, json=lambda: {"data": []})

    monkeypatch.setattr(discovery_api, "validate_outbound_url", lambda url, allow_private=False: url.rstrip("/"))
    monkeypatch.setattr(discovery_api.httpx, "AsyncClient", FakeAsyncClient)

    res = client.post(f"/api/v1/systems/{s['id']}/discover-inventory", headers=hdr)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["forms_count"] == 1
    assert body["fields_count"] == 1
    assert body["files_count"] == 1

    summary = client.get(f"/api/v1/systems/{s['id']}/inventory-summary", headers=hdr)
    assert summary.status_code == 200, summary.text
    s_body = summary.json()
    assert len(s_body["forms"]) == 1
    assert len(s_body["fields"]) == 1
    assert len(s_body["files"]) == 1


def test_discover_inventory_background_mode_and_job_status(monkeypatch) -> None:
    from types import SimpleNamespace
    from app.api.v1 import discovery as discovery_api

    client = TestClient(app)
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@veridox.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@veridox.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "BG1", "company_name": "BG Co"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "BG Audit"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "engagement_id": e["id"], "name": "Frappe BG", "system_type": "erp"},
    ).json()
    conn = client.post(
        "/api/v1/connectors",
        headers=hdr,
        json={
            "client_id": c["id"],
            "engagement_id": e["id"],
            "system_id": s["id"],
            "connector_type": "frappe",
            "name": "Frappe BG Conn",
            "config": {"base_url": "https://erp.example.com", "allow_private_network": False},
        },
    )
    assert conn.status_code == 201, conn.text

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url: str, params: dict | None = None):
            params = params or {}
            if int(params.get("limit_start", 0)) > 0:
                return SimpleNamespace(status_code=200, json=lambda: {"data": []})
            if url == "/api/resource/DocType":
                return SimpleNamespace(status_code=200, json=lambda: {"data": [{"name": "Customer"}]})
            if url == "/api/resource/DocField":
                return SimpleNamespace(status_code=200, json=lambda: {"data": [{"name": "f1", "parent": "Customer", "fieldname": "customer_name", "fieldtype": "Data"}]})
            return SimpleNamespace(status_code=200, json=lambda: {"data": []})

    monkeypatch.setattr(discovery_api, "validate_outbound_url", lambda url, allow_private=False: url.rstrip("/"))
    monkeypatch.setattr(discovery_api.httpx, "AsyncClient", FakeAsyncClient)

    start_res = client.post(f"/api/v1/systems/{s['id']}/discover-inventory?background=true", headers=hdr)
    assert start_res.status_code == 202, start_res.text
    job_id = start_res.json()["job_id"]

    job_res = client.get(f"/api/v1/discovery/systems/{s['id']}/jobs/{job_id}", headers=hdr)
    assert job_res.status_code == 200, job_res.text
    j_body = job_res.json()
    assert j_body["status"] == "completed"
    assert j_body["forms_count"] == 1
    assert j_body["fields_count"] == 1
    assert j_body["files_count"] == 0
