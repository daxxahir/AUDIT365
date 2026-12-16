from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_stage8_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE signed_integrity_checkpoints, monitoring_coverage, collection_errors, "
                "collection_checkpoints, audit_events, connector_capabilities, connector_credentials, connectors, "
                "system_environments, connected_systems, engagement_assignments, engagement_scopes, "
                "audit_engagements, client_authorizations, client_contacts, clients, "
                "audit_access_logs, refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def test_all_six_monitoring_engines_route_into_stage4_and_redact() -> None:
    client = TestClient(app)
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@audit360.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@audit360.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "M1", "company_name": "Monitor Corp"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Full Monitor"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "engagement_id": e["id"], "name": "Prod-Stack", "system_type": "custom_application"},
    ).json()
    sid = s["id"]

    assert client.post(f"/api/v1/application-monitoring/{sid}/events", headers=hdr, json=[{"action": "submit", "component_type": "Invoice", "component_name": "Sales Invoice", "record_id": "SINV-1"}]).status_code == 202
    assert client.post(f"/api/v1/api-monitoring/{sid}/events", headers=hdr, json=[{"endpoint": "/api/login", "http_method": "POST", "status_code": 401, "auth_failure": True, "request_payload": {"password": "raw"}}]).status_code == 202
    assert client.post(f"/api/v1/authentication-monitoring/{sid}/events", headers=hdr, json=[{"auth_action": "login_failure", "actor_id": "bob@client.test", "metadata": {"token": "abc"}}]).status_code == 202
    assert client.post(f"/api/v1/runtime-monitoring/{sid}/events", headers=hdr, json=[{"runtime_type": "function_failed", "function_name": "sync_ledger", "exception_type": "TimeoutError"}]).status_code == 202
    assert client.post(f"/api/v1/file-monitoring/{sid}/events", headers=hdr, json=[{"file_action": "modify", "file_path": "/etc/nginx/nginx.conf", "file_hash": "abcd"}]).status_code == 202
    assert client.post(f"/api/v1/infrastructure-monitoring/{sid}/events", headers=hdr, json=[{"infra_type": "service_failure", "host_name": "win-srv-01", "component_name": "postgresql", "metrics": {"cpu_pct": 92.5}}]).status_code == 202

    evs = client.get(f"/api/v1/events?system_id={sid}", headers=hdr).json()
    assert len(evs) == 6
    api_ev = next(x for x in evs if x["event_category"] == "API and Integration")
    assert api_ev["metadata"]["request_payload"]["password"] == "[REDACTED]"
