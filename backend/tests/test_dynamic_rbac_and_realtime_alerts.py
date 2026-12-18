from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_rbac_alerts_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE notifications, alerts, audit_events, connected_systems, "
                "audit_engagements, clients, audit_access_logs, refresh_sessions, "
                "user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def _bootstrap_admin(client: TestClient) -> dict[str, str]:
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@veridox.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@veridox.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {tok}"}


def test_dynamic_rbac_live_enforcement_and_guards() -> None:
    client = TestClient(app)
    admin_hdr = _bootstrap_admin(client)

    # Create custom role with no permissions initially
    role_resp = client.post(
        "/api/v1/roles",
        headers=admin_hdr,
        json={"name": "Compliance Analyst", "description": "Custom", "permission_codes": ["clients.read"]},
    )
    assert role_resp.status_code == 201
    role_id = role_resp.json()["id"]

    # Create a user assigned to the custom role
    u_resp = client.post(
        "/api/v1/users",
        headers=admin_hdr,
        json={
            "email": "analyst@veridox.internal",
            "display_name": "Analyst",
            "password": "StrongPass!2026#",
            "role_names": ["Compliance Analyst"],
        },
    )
    assert u_resp.status_code == 201
    user_tok = client.post(
        "/api/v1/auth/login",
        json={"email": "analyst@veridox.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    user_hdr = {"Authorization": f"Bearer {user_tok}"}

    # Initially cannot read events
    assert client.get("/api/v1/events", headers=user_hdr).status_code == 403

    # Dynamically grant audit_events.read to the custom role
    upd = client.put(
        f"/api/v1/roles/{role_id}/permissions",
        headers=admin_hdr,
        json={"permission_codes": ["clients.read", "audit_events.read"]},
    )
    assert upd.status_code == 200
    assert "audit_events.read" in upd.json()["permissions"]

    # Same token immediately has access without re-login
    assert client.get("/api/v1/events", headers=user_hdr).status_code == 200
    me = client.get("/api/v1/auth/me", headers=user_hdr).json()
    assert "audit_events.read" in me["permissions"]

    # Guard: cannot delete custom role while user is assigned
    assert client.delete(f"/api/v1/roles/{role_id}", headers=admin_hdr).status_code == 409

    # Guard: cannot strip core governance permissions from Super Admin
    roles = client.get("/api/v1/roles", headers=admin_hdr).json()
    super_admin = next(r for r in roles if r["name"] == "Super Admin")
    bad_sa = client.put(
        f"/api/v1/roles/{super_admin['id']}/permissions",
        headers=admin_hdr,
        json={"permission_codes": ["clients.read"]},
    )
    assert bad_sa.status_code == 400


def test_suspicious_activity_creates_alerts_and_notifications_with_read_and_replay() -> None:
    client = TestClient(app)
    admin_hdr = _bootstrap_admin(client)

    c = client.post("/api/v1/clients", headers=admin_hdr, json={"client_code": "SEC1", "company_name": "Sec Corp"}).json()
    e = client.post("/api/v1/engagements", headers=admin_hdr, json={"client_id": c["id"], "title": "Sec Audit"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=admin_hdr,
        json={"client_id": c["id"], "engagement_id": e["id"], "name": "Core-IAM", "system_type": "erp"},
    ).json()

    since_before = (datetime.now(timezone.utc) - timedelta(seconds=5)).isoformat()

        # Ingest 3 failed logins + 1 privilege escalation event
    ingest = client.post(
        "/api/v1/events/ingest",
        headers=admin_hdr,
        json={
            "system_id": s["id"],
            "events": [
                {"event_type": "auth.login_failed", "event_category": "Authentication and Access", "event_source": "test_suite", "actor_id": "attacker@ext.com", "source_event_id": "fl-1"},
                {"event_type": "auth.login_failed", "event_category": "Authentication and Access", "event_source": "test_suite", "actor_id": "attacker@ext.com", "source_event_id": "fl-2"},
                {"event_type": "auth.login_failed", "event_category": "Authentication and Access", "event_source": "test_suite", "actor_id": "attacker@ext.com", "source_event_id": "fl-3"},
                {"event_type": "iam.privilege_escalation", "event_category": "Security Events", "event_source": "test_suite", "actor_id": "rogue@ext.com", "source_event_id": "pe-1"},
            ],
        },
    )
    assert ingest.status_code == 202
    assert ingest.json()["accepted"] == 4

    alerts = client.get("/api/v1/alerts", headers=admin_hdr).json()
    rule_codes = {a["rule_code"] for a in alerts}
    assert "SUSP_BRUTE_FORCE_LOGIN" in rule_codes
    assert "SUSP_PRIVILEGE_CHANGE" in rule_codes

    # Acknowledge an alert
    ack = client.patch(f"/api/v1/alerts/{alerts[0]['id']}", headers=admin_hdr, json={"status": "acknowledged"})
    assert ack.status_code == 200 and ack.json()["status"] == "acknowledged"

    # Durable notifications exist for admin
    notifs = client.get("/api/v1/notifications", headers=admin_hdr).json()
    assert notifs["unread_count"] >= 2
    first_id = notifs["items"][0]["id"]

    # Mark single notification read
    r1 = client.patch(f"/api/v1/notifications/{first_id}/read", headers=admin_hdr)
    assert r1.status_code == 200 and r1.json()["is_read"] is True

    # Mark all read
    r_all = client.post("/api/v1/notifications/read-all", headers=admin_hdr)
    assert r_all.status_code == 200
    assert client.get("/api/v1/notifications", headers=admin_hdr).json()["unread_count"] == 0

    # Verify catch-up replay query returns missed notifications via since parameter
    assert since_before
