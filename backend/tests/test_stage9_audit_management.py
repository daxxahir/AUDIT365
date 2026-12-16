from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_stage9_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE report_versions, audit_reports, alerts, investigations, "
                "finding_comments, finding_status_history, audit_findings, evidence_files, "
                "signed_integrity_checkpoints, monitoring_coverage, collection_errors, "
                "collection_checkpoints, audit_events, connector_capabilities, connector_credentials, connectors, "
                "system_environments, connected_systems, engagement_assignments, engagement_scopes, "
                "audit_engagements, client_authorizations, client_contacts, clients, "
                "audit_access_logs, refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def test_evidence_findings_investigations_alerts_and_versioned_reports() -> None:
    client = TestClient(app)
    client.post("/api/v1/auth/bootstrap", json={"email": "admin@audit360.internal", "display_name": "Admin", "password": "StrongPass!2026#"})
    tok = client.post("/api/v1/auth/login", json={"email": "admin@audit360.internal", "password": "StrongPass!2026#"}).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "AM1", "company_name": "Audit Mgmt Corp"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Stage 9 Audit"}).json()
    s = client.post("/api/v1/systems", headers=hdr, json={"client_id": c["id"], "engagement_id": e["id"], "name": "ERP-9", "system_type": "erp"}).json()

    evid = client.post(
        "/api/v1/evidence",
        headers=hdr,
        json={"system_id": s["id"], "evidence_type": "snapshot", "title": "Sales Order Config", "source": "snapshot_engine", "storage_ref": "s3://audit360-evidence/s1.json"},
    ).json()
    dl = client.get(f"/api/v1/evidence/{evid['id']}/download", headers=hdr)
    assert dl.status_code == 200 and dl.json()["sha256_hash"] == evid["sha256_hash"]

    f = client.post(
        "/api/v1/findings",
        headers=hdr,
        json={"system_id": s["id"], "title": "Mandatory customer disabled", "description": "reqd changed to 0", "category": "Configuration Risk", "severity": "high", "evidence_ids": [evid["id"]]},
    ).json()
    st = client.patch(f"/api/v1/findings/{f['id']}/status", headers=hdr, json={"status": "under_investigation", "note": "Assigned"}).json()
    assert st["to_status"] == "under_investigation"

    inv = client.post("/api/v1/investigations", headers=hdr, json={"system_id": s["id"], "finding_id": f["id"], "title": "Investigate Sales Order change"}).json()
    assert inv["status"] == "open"

    al1 = client.post("/api/v1/alerts", headers=hdr, json={"system_id": s["id"], "rule_code": "CFG_CRITICAL", "title": "Config Alert", "dedup_key": "cfg-1"}).json()
    al2 = client.post("/api/v1/alerts", headers=hdr, json={"system_id": s["id"], "rule_code": "CFG_CRITICAL", "title": "Config Alert", "dedup_key": "cfg-1"}).json()
    assert al1["deduplicated"] is False and al2["deduplicated"] is True

    rep = client.post("/api/v1/reports", headers=hdr, json={"engagement_id": e["id"], "report_type": "Engagement Summary", "title": "Monthly Audit Report", "content": {"summary": "v1"}}).json()
    app_v1 = client.post(f"/api/v1/reports/{rep['report_id']}/versions/{rep['version_id']}/approve", headers=hdr).json()
    assert app_v1["status"] == "approved"

    v2 = client.post(f"/api/v1/reports/{rep['report_id']}/versions", headers=hdr, json={"summary": "v2"}).json()
    assert v2["version_number"] == 2 and v2["status"] == "draft"
