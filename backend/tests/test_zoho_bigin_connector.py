from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from app.connectors.registry import connector_registry
from app.connectors.zoho_bigin import parse_zoho_secret, resolve_zoho_urls
from app.core.security import decrypt_connector_secret
from app.database.session import SessionLocal, engine
from app.main import app
from app.models.organization import ConnectorCredential


@pytest.fixture(autouse=True)
def clean_zoho_test_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE discovered_objects, discovery_jobs, collection_checkpoints, "
                "connector_credentials, connectors, connected_systems, audit_engagements, clients, "
                "audit_access_logs, refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def test_zoho_bigin_url_and_secret_parsing() -> None:
    assert "zoho_bigin" in connector_registry.list_types()
    accounts, api = resolve_zoho_urls({"region": "in"})
    assert accounts == "https://accounts.zoho.in"
    assert api == "https://www.zohoapis.in"

    parsed = parse_zoho_secret(json.dumps({"client_id": "cid", "client_secret": "csec", "grant_code": "1000.abc.def"}))
    assert parsed == {"client_id": "cid", "client_secret": "csec", "grant_code": "1000.abc.def"}


def test_zoho_bigin_inventory_discovery_exchanges_code_and_returns_forms_fields_files(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fake_exchange(accounts_url: str, params: dict[str, str], timeout: float = 15.0) -> tuple[dict[str, Any] | None, str | None]:
        assert accounts_url == "https://accounts.zoho.in"
        assert params["grant_type"] == "authorization_code"
        return {"access_token": "zoho-access-123", "refresh_token": "1000.persisted.refresh"}, None

    monkeypatch.setattr("app.connectors.zoho_bigin._exchange_token", fake_exchange)

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/bigin/v2/settings/modules":
            return httpx.Response(
                200,
                json={
                    "modules": [
                        {
                            "api_name": "Contacts",
                            "module_name": "Contacts",
                            "plural_label": "Contacts",
                            "api_supported": True,
                            "modified_time": "2026-12-17T10:00:00+05:30",
                            "modified_by": {"name": "Admin"},
                        }
                    ]
                },
            )
        if path == "/bigin/v2/settings/fields":
            return httpx.Response(
                200,
                json={
                    "fields": [
                        {
                            "api_name": "Email",
                            "field_label": "Email",
                            "data_type": "email",
                            "custom_field": False,
                            "modified_time": "2026-12-17T10:00:00+05:30",
                        }
                    ]
                },
            )
        if path == "/bigin/v2/Contacts":
            return httpx.Response(200, json={"data": [{"id": "rec-1"}]})
        if path == "/bigin/v2/Contacts/rec-1/Attachments":
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "id": "att-1",
                            "File_Name": "nda.pdf",
                            "Size": 1024,
                            "Modified_Time": "2026-12-17T10:05:00+05:30",
                            "Owner": {"name": "Admin"},
                        }
                    ]
                },
            )
        return httpx.Response(404, json={})

    transport = httpx.MockTransport(handler)
    real_client = httpx.Client

    def fake_client(*args: Any, **kwargs: Any) -> httpx.Client:
        kwargs["transport"] = transport
        return real_client(*args, **kwargs)

    monkeypatch.setattr("app.api.v1.discovery.httpx.Client", fake_client)

    client = TestClient(app)
    client.post("/api/v1/auth/bootstrap", json={"email": "admin@veridox.internal", "display_name": "Admin", "password": "StrongPass!2026#"})
    tok = client.post("/api/v1/auth/login", json={"email": "admin@veridox.internal", "password": "StrongPass!2026#"}).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "ZB1", "company_name": "Zoho Corp"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Zoho Audit"}).json()
    s = client.post("/api/v1/systems", headers=hdr, json={"client_id": c["id"], "engagement_id": e["id"], "name": "Bigin Prod", "system_type": "crm"}).json()

    conn = client.post(
        "/api/v1/connectors",
        headers=hdr,
        json={
            "system_id": s["id"],
            "connector_type": "zoho_bigin",
            "name": "Zoho Bigin",
            "config": {"region": "in", "base_url": "https://www.zohoapis.in"},
            "secret_payload": json.dumps({"client_id": "cid", "client_secret": "csec", "grant_code": "1000.code.1"}),
        },
    )
    assert conn.status_code == 201
    conn_id = conn.json()["id"]

    inv = client.post(f"/api/v1/systems/{s['id']}/discover-inventory", headers=hdr)
    assert inv.status_code == 200
    inv_body = inv.json()
    assert inv_body["forms_count"] == 1
    assert inv_body["fields_count"] == 1
    assert inv_body["files_count"] == 1

    summary = client.get(f"/api/v1/systems/{s['id']}/inventory-summary", headers=hdr)
    assert summary.status_code == 200
    body = summary.json()
    assert len(body["forms"]) == 1 and body["forms"][0]["name"] == "Contacts"
    assert len(body["fields"]) == 1 and body["fields"][0]["name"] == "Email"
    assert len(body["files"]) == 1 and body["files"][0]["name"] == "nda.pdf"

    with SessionLocal() as db:
        cred = db.scalar(select(ConnectorCredential).where(ConnectorCredential.connector_id == conn_id))
        assert cred is not None
        stored = json.loads(decrypt_connector_secret(cred.encrypted_secret))
        assert stored["refresh_token"] == "1000.persisted.refresh"
        assert "grant_code" not in stored


def test_zoho_sync_retries_and_survives_partial_module_timeouts(monkeypatch: Any) -> None:
    """Transient Zoho Bigin timeouts retry automatically and single-module timeouts do not abort other modules."""
    monkeypatch.setattr("app.services.sync_engine.time.sleep", lambda *_args, **_kwargs: None)
    monkeypatch.setattr("app.connectors.zoho_bigin.time.sleep", lambda *_args, **_kwargs: None)

    attempts: dict[str, int] = {}
    force_all_timeout = {"enabled": False}

    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url).startswith("https://accounts.zoho.in/oauth/v2/token"):
            return httpx.Response(200, json={"access_token": "tok-sync-1", "expires_in": 3600})

        path = request.url.path
        attempts[path] = attempts.get(path, 0) + 1
        if force_all_timeout["enabled"]:
            raise httpx.ReadTimeout("timed out", request=request)

        if path == "/bigin/v2/Contacts":
            if attempts[path] == 1:
                raise httpx.ReadTimeout("timed out", request=request)
            return httpx.Response(
                200,
                json={
                    "data": [
                        {
                            "id": "c-101",
                            "Modified_Time": "2026-12-28T10:00:00+05:30",
                            "Modified_By": {"id": "u-1", "name": "Hirenji", "email": "hirenji@example.com"},
                        }
                    ]
                },
            )
        if path == "/bigin/v2/Deals":
            raise httpx.ReadTimeout("timed out", request=request)
        if path == "/bigin/v2/Accounts":
            return httpx.Response(304)
        return httpx.Response(204)

    transport = httpx.MockTransport(handler)
    real_client = httpx.Client

    def fake_client(*args: Any, **kwargs: Any) -> httpx.Client:
        kwargs["transport"] = transport
        return real_client(*args, **kwargs)

    monkeypatch.setattr("app.connectors.zoho_bigin.httpx.Client", fake_client)
    monkeypatch.setattr("app.services.sync_engine.httpx.Client", fake_client)

    client = TestClient(app)
    client.post("/api/v1/auth/bootstrap", json={"email": "admin@veridox.internal", "display_name": "Admin", "password": "StrongPass!2026#"})
    tok = client.post("/api/v1/auth/login", json={"email": "admin@veridox.internal", "password": "StrongPass!2026#"}).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "ZB2", "company_name": "Zoho Sync Corp"}).json()
    s = client.post("/api/v1/systems", headers=hdr, json={"client_id": c["id"], "name": "Zoho Bigin", "system_type": "crm"}).json()
    conn = client.post(
        "/api/v1/connectors",
        headers=hdr,
        json={
            "system_id": s["id"],
            "connector_type": "zoho_bigin",
            "name": "Zoho Bigin",
            "config": {"region": "in", "base_url": "https://www.zohoapis.in"},
            "secret_payload": json.dumps({"client_id": "cid", "client_secret": "csec", "refresh_token": "1000.ref.1"}),
        },
    )
    assert conn.status_code == 201

    sync_res = client.post(f"/api/v1/systems/{s['id']}/sync", headers=hdr)
    assert sync_res.status_code == 200
    body = sync_res.json()
    assert body["synced"] == 1
    assert any("Deals" in w and "timed out" in w for w in body["warnings"])
    assert not any("Accounts" in w for w in body["warnings"])
    assert attempts["/bigin/v2/Contacts"] == 2  # 1 timeout + 1 retry success

    force_all_timeout["enabled"] = True
    fail_res = client.post(f"/api/v1/systems/{s['id']}/sync", headers=hdr)
    assert fail_res.status_code == 504
    assert "timed out" in fail_res.json()["detail"].lower()
