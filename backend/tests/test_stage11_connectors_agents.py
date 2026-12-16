from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_stage11_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE agent_registrations, backup_records, legal_holds, retention_policies, "
                "report_versions, audit_reports, alerts, investigations, "
                "finding_comments, finding_status_history, audit_findings, evidence_files, "
                "signed_integrity_checkpoints, monitoring_coverage, collection_errors, "
                "collection_checkpoints, audit_events, connector_capabilities, connector_credentials, connectors, "
                "system_environments, connected_systems, engagement_assignments, engagement_scopes, "
                "audit_engagements, client_authorizations, client_contacts, clients, "
                "audit_access_logs, refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def test_connector_catalog_and_agent_enrollment_revocation() -> None:
    client = TestClient(app)
    client.post("/api/v1/auth/bootstrap", json={"email": "admin@audit360.internal", "display_name": "Admin", "password": "StrongPass!2026#"})
    tok = client.post("/api/v1/auth/login", json={"email": "admin@audit360.internal", "password": "StrongPass!2026#"}).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    cat = client.get("/api/v1/connectors/catalog", headers=hdr).json()["connectors"]
    for expected in ("frappe", "mariadb", "mysql", "postgresql", "rest_api", "zoho_bigin", "zoho_crm", "sap"):
        assert expected in cat

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "AG1", "company_name": "Agent Corp"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Agent Audit"}).json()
    s = client.post("/api/v1/systems", headers=hdr, json={"client_id": c["id"], "engagement_id": e["id"], "name": "Win-Host-01", "system_type": "server"}).json()

    enr = client.post(
        "/api/v1/agents/enroll",
        headers=hdr,
        json={"system_id": s["id"], "os_type": "windows", "hostname": "WIN-SRV-01", "capabilities": ["services", "file_integrity"]},
    )
    assert enr.status_code == 201
    aid = enr.json()["agent_id"]

    hb = client.post(f"/api/v1/agents/{aid}/heartbeat", headers=hdr)
    assert hb.status_code == 200

    rev = client.post(f"/api/v1/agents/{aid}/revoke", headers=hdr)
    assert rev.status_code == 200 and rev.json()["status"] == "revoked"

    hb_after = client.post(f"/api/v1/agents/{aid}/heartbeat", headers=hdr)
    assert hb_after.status_code == 403
