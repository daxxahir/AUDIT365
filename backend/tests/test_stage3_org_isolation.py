from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_stage3_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE connector_capabilities, connector_credentials, connectors, "
                "system_environments, connected_systems, engagement_assignments, engagement_scopes, "
                "audit_engagements, client_authorizations, client_contacts, clients, "
                "audit_access_logs, refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def _setup_admin(client: TestClient) -> str:
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@audit360.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    res = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@audit360.internal", "password": "StrongPass!2026#"},
    )
    return res.json()["access_token"]


def test_authorization_approval_and_engagement_lifecycle() -> None:
    client = TestClient(app)
    token = _setup_admin(client)
    hdr = {"Authorization": f"Bearer {token}"}

    c1 = client.post("/api/v1/clients", headers=hdr, json={"client_code": "C001", "company_name": "Alpha Corp"}).json()
    auth = client.post(
        f"/api/v1/clients/{c1['id']}/authorizations",
        headers=hdr,
        json={
            "authorization_type": "Monitoring Authorization",
            "title": "Alpha 2026 Auth",
            "authorized_by_name": "CFO Alpha",
            "document_hash": "a" * 64,
            "storage_ref": "s3://audit360-evidence/auth/alpha.pdf",
        },
    ).json()
    # Uploading must not auto-approve
    assert auth["status"] == "uploaded"

    eng = client.post(
        "/api/v1/engagements",
        headers=hdr,
        json={"client_id": c1["id"], "authorization_id": auth["id"], "title": "Alpha Continuous Audit"},
    ).json()
    assert eng["status"] == "draft"

    # Cannot activate without approved authorization
    fail_act = client.patch(f"/api/v1/engagements/{eng['id']}/status", headers=hdr, json={"status": "active"})
    assert fail_act.status_code == 400

    # Approve authorization then activate engagement
    app_auth = client.post(f"/api/v1/clients/{c1['id']}/authorizations/{auth['id']}/approve", headers=hdr)
    assert app_auth.status_code == 200
    assert app_auth.json()["status"] == "approved"

    ok_act = client.patch(f"/api/v1/engagements/{eng['id']}/status", headers=hdr, json={"status": "active"})
    assert ok_act.status_code == 200
    assert ok_act.json()["status"] == "active"


def test_cross_client_and_cross_engagement_isolation() -> None:
    client = TestClient(app)
    admin_token = _setup_admin(client)
    admin_hdr = {"Authorization": f"Bearer {admin_token}"}

    # Create Auditor A
    aud_user = client.post(
        "/api/v1/users",
        headers=admin_hdr,
        json={
            "email": "auditor_a@audit360.internal",
            "display_name": "Auditor A",
            "password": "AuditorPass!2026#",
            "role_names": ["Auditor"],
        },
    ).json()

    # Create two clients and two engagements
    c1 = client.post("/api/v1/clients", headers=admin_hdr, json={"client_code": "CL1", "company_name": "Client One"}).json()
    c2 = client.post("/api/v1/clients", headers=admin_hdr, json={"client_code": "CL2", "company_name": "Client Two"}).json()
    e1 = client.post("/api/v1/engagements", headers=admin_hdr, json={"client_id": c1["id"], "title": "Eng One"}).json()
    e2 = client.post("/api/v1/engagements", headers=admin_hdr, json={"client_id": c2["id"], "title": "Eng Two"}).json()

    # Register systems on each engagement
    s1 = client.post(
        "/api/v1/systems",
        headers=admin_hdr,
        json={"client_id": c1["id"], "engagement_id": e1["id"], "name": "ERP-1", "system_type": "erp"},
    ).json()
    s2 = client.post(
        "/api/v1/systems",
        headers=admin_hdr,
        json={"client_id": c2["id"], "engagement_id": e2["id"], "name": "ERP-2", "system_type": "erp"},
    ).json()

    # Assign Auditor A only to Eng One
    assign = client.post(
        f"/api/v1/engagements/{e1['id']}/assignments",
        headers=admin_hdr,
        json={"user_id": aud_user["id"], "role_in_engagement": "auditor"},
    )
    assert assign.status_code == 201

    # Login as Auditor A
    aud_token = client.post(
        "/api/v1/auth/login",
        json={"email": "auditor_a@audit360.internal", "password": "AuditorPass!2026#"},
    ).json()["access_token"]
    aud_hdr = {"Authorization": f"Bearer {aud_token}"}

    # Auditor A sees only Client 1, Engagement 1, System 1
    assert [c["id"] for c in client.get("/api/v1/clients", headers=aud_hdr).json()] == [c1["id"]]
    assert [e["id"] for e in client.get("/api/v1/engagements", headers=aud_hdr).json()] == [e1["id"]]
    assert [s["id"] for s in client.get("/api/v1/systems", headers=aud_hdr).json()] == [s1["id"]]

    # Direct access to Client 2 must be denied (403)
    assert client.get(f"/api/v1/clients/{c2['id']}", headers=aud_hdr).status_code == 403
    assert s2["id"] != s1["id"]
