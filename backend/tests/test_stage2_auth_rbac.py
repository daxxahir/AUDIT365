from __future__ import annotations

import os
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_identity_tables() -> None:
    with engine.begin() as conn:
        conn.execute(text("TRUNCATE TABLE audit_access_logs, refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users RESTART IDENTITY CASCADE"))


def _bootstrap_and_login(client: TestClient, email: str = "admin@audit360.internal", password: str = "StrongPass!2026#") -> tuple[str, str]:
    resp = client.post(
        "/api/v1/auth/bootstrap",
        json={"email": email, "display_name": "Root Admin", "password": password},
    )
    assert resp.status_code == 201, resp.text
    login_resp = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login_resp.status_code == 200, login_resp.text
    data = login_resp.json()
    return data["access_token"], data["refresh_token"]


def test_bootstrap_only_once_and_login() -> None:
    client = TestClient(app)
    access, _ = _bootstrap_and_login(client)
    second = client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "other@audit360.internal", "display_name": "Other", "password": "StrongPass!2026#"},
    )
    assert second.status_code == 409

    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access}"})
    assert me.status_code == 200
    assert "Super Admin" in me.json()["roles"]
    assert "users.create" in me.json()["permissions"]


def test_refresh_rotation_and_reuse_detection() -> None:
    client = TestClient(app)
    _, refresh1 = _bootstrap_and_login(client)

    r1 = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh1})
    assert r1.status_code == 200
    refresh2 = r1.json()["refresh_token"]
    assert refresh2 != refresh1

    # Reusing refresh1 must fail and revoke the family (including refresh2)
    reuse = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh1})
    assert reuse.status_code == 401

    after_revoke = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh2})
    assert after_revoke.status_code == 401


def test_account_lockout_after_failed_attempts() -> None:
    client = TestClient(app)
    _bootstrap_and_login(client)
    for _ in range(5):
        r = client.post("/api/v1/auth/login", json={"email": "admin@audit360.internal", "password": "WrongPassword123"})
        assert r.status_code == 401

    locked = client.post("/api/v1/auth/login", json={"email": "admin@audit360.internal", "password": "StrongPass!2026#"})
    assert locked.status_code == 423


def test_rbac_permission_enforcement_and_access_logs() -> None:
    client = TestClient(app)
    admin_access, _ = _bootstrap_and_login(client)

    # Create an Auditor user
    u_resp = client.post(
        "/api/v1/users",
        headers={"Authorization": f"Bearer {admin_access}"},
        json={
            "email": "auditor@audit360.internal",
            "display_name": "Jane Auditor",
            "password": "AuditorPass!2026#",
            "role_names": ["Auditor"],
        },
    )
    assert u_resp.status_code == 201, u_resp.text

    auditor_login = client.post(
        "/api/v1/auth/login",
        json={"email": "auditor@audit360.internal", "password": "AuditorPass!2026#"},
    )
    assert auditor_login.status_code == 200
    auditor_access = auditor_login.json()["access_token"]

    # Auditor cannot create users (403 Forbidden)
    denied = client.post(
        "/api/v1/users",
        headers={"Authorization": f"Bearer {auditor_access}"},
        json={
            "email": "x@audit360.internal",
            "display_name": "X",
            "password": "StrongPass!2026#",
            "role_names": ["Viewer"],
        },
    )
    assert denied.status_code == 403

    # Admin can inspect access logs and see permission.denied
    logs = client.get("/api/v1/security/access-logs", headers={"Authorization": f"Bearer {admin_access}"})
    assert logs.status_code == 200
    actions = [item["action"] for item in logs.json()]
    assert "permission.denied:users.create" in actions


def test_session_revocation_and_password_change() -> None:
    client = TestClient(app)
    access, refresh = _bootstrap_and_login(client)

    sess_resp = client.get("/api/v1/auth/sessions", headers={"Authorization": f"Bearer {access}"})
    assert sess_resp.status_code == 200
    sessions = sess_resp.json()
    assert len(sessions) == 1

    chg = client.post(
        "/api/v1/auth/change-password",
        headers={"Authorization": f"Bearer {access}"},
        json={"current_password": "StrongPass!2026#", "new_password": "NewStrongPass!2026#"},
    )
    assert chg.status_code == 200

    # Old refresh token should now be revoked
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": refresh})
    assert r.status_code == 401

    # New password works
    relogin = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@audit360.internal", "password": "NewStrongPass!2026#"},
    )
    assert relogin.status_code == 200


def test_password_strength_security_headers_and_logout_all() -> None:
    client = TestClient(app)
    weak = client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@audit360.internal", "display_name": "Admin", "password": "weakpasswordonly"},
    )
    assert weak.status_code == 422

    access, refresh = _bootstrap_and_login(client)
    me_resp = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access}"})
    assert me_resp.headers.get("Cache-Control") == "no-store"
    assert me_resp.headers.get("X-Frame-Options") == "DENY"
    assert me_resp.headers.get("X-Content-Type-Options") == "nosniff"

    out_all = client.post("/api/v1/auth/logout-all", headers={"Authorization": f"Bearer {access}"})
    assert out_all.status_code == 200
    assert out_all.json()["revoked_count"] == 1

    assert client.post("/api/v1/auth/refresh", json={"refresh_token": refresh}).status_code == 401
