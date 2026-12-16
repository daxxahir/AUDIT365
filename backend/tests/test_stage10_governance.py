from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_stage10_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE backup_records, legal_holds, retention_policies, "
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


def test_legal_hold_blocks_deletion_and_backup_verifies() -> None:
    client = TestClient(app)
    client.post("/api/v1/auth/bootstrap", json={"email": "admin@audit360.internal", "display_name": "Admin", "password": "StrongPass!2026#"})
    tok = client.post("/api/v1/auth/login", json={"email": "admin@audit360.internal", "password": "StrongPass!2026#"}).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "GOV1", "company_name": "Gov Corp"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Gov Audit"}).json()
    s = client.post("/api/v1/systems", headers=hdr, json={"client_id": c["id"], "engagement_id": e["id"], "name": "ERP-10", "system_type": "erp"}).json()

    evid = client.post(
        "/api/v1/evidence",
        headers=hdr,
        json={"system_id": s["id"], "evidence_type": "export", "title": "Audit Export", "source": "manual", "storage_ref": "s3://audit360-evidence/exp.json"},
    ).json()

    hold = client.post("/api/v1/retention/legal-holds", headers=hdr, json={"client_id": c["id"], "reason": "Litigation hold"})
    assert hold.status_code == 201

    # Deletion blocked by active legal hold
    del_resp = client.delete(f"/api/v1/retention/evidence/{evid['id']}", headers=hdr)
    assert del_resp.status_code == 409

    # Backup checkpoints & verify SHA-256
    bk = client.post("/api/v1/backup/checkpoints", headers=hdr)
    assert bk.status_code == 201
    assert bk.json()["verified"] is True

    # Coverage summary never claims verified without configured capabilities
    cov = client.get(f"/api/v1/security/coverage-summary/{s['id']}", headers=hdr).json()
    assert cov["overall_state"] == "not_configured"
