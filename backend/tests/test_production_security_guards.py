from __future__ import annotations

import asyncio

from fastapi.testclient import TestClient
import pytest

from app import main as main_mod
from app.main import app, lifespan


def test_security_headers_and_health_probes() -> None:
    client = TestClient(app)

    r_live = client.get("/healthz")
    assert r_live.status_code == 200
    assert r_live.json() == {"status": "alive"}

    r_ready = client.get("/readyz")
    assert r_ready.status_code == 200
    assert r_ready.json()["status"] == "ok"

    r_api = client.get("/api/v1/health")
    assert r_api.status_code == 200
    assert r_api.headers["x-content-type-options"] == "nosniff"
    assert r_api.headers["x-frame-options"] == "DENY"
    assert r_api.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert "camera=()" in r_api.headers["permissions-policy"]
    assert "default-src 'none'" in r_api.headers["content-security-policy"]

    r_auth = client.post("/api/v1/auth/login", json={"email": "nobody@example.com", "password": "wrong"})
    assert r_auth.headers.get("cache-control") == "no-store"


def test_production_startup_blocks_default_secrets(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(main_mod.settings, "app_env", "production")
    monkeypatch.setattr(main_mod.settings, "jwt_secret_key", "dev-only-change-in-production-32-bytes")
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        asyncio.run(lifespan(app).__aenter__())

    monkeypatch.setattr(main_mod.settings, "jwt_secret_key", "prod-strong-secret-key-at-least-32-chars!!")
    monkeypatch.setattr(main_mod.settings, "connector_encryption_key", None)
    with pytest.raises(RuntimeError, match="CONNECTOR_ENCRYPTION_KEY"):
        asyncio.run(lifespan(app).__aenter__())

    monkeypatch.setattr(main_mod.settings, "connector_encryption_key", "prod-distinct-connector-key-32-chars!!")
    monkeypatch.setattr(main_mod.settings, "database_url", "postgresql+psycopg://veridox:veridox_dev_password@127.0.0.1:5432/veridox")
    with pytest.raises(RuntimeError, match="database password"):
        asyncio.run(lifespan(app).__aenter__())


def test_httponly_cookie_auth_metrics_and_trusted_proxy() -> None:
    from starlette.requests import Request as StarletteRequest
    from app.middleware.request_id import get_client_ip

    # Trusted proxy vs untrusted peer X-Forwarded-For spoofing test
    untrusted_req = StarletteRequest(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [(b"x-forwarded-for", b"203.0.113.50")],
            "client": ("198.51.100.10", 12345),
        }
    )
    assert get_client_ip(untrusted_req) == "198.51.100.10"

    trusted_req = StarletteRequest(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [(b"x-forwarded-for", b"203.0.113.50, 127.0.0.1")],
            "client": ("127.0.0.1", 12345),
        }
    )
    assert get_client_ip(trusted_req) == "203.0.113.50"

    client = TestClient(app)
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@veridox.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@veridox.internal", "password": "StrongPass!2026#"},
    )
    assert login_res.status_code == 200
    assert "veridox_access_token" in client.cookies
    assert "veridox_refresh_token" in client.cookies

    # /auth/me and /events/dashboard-summary work purely via HttpOnly cookie (no Authorization header)
    me_res = client.get("/api/v1/auth/me")
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "admin@veridox.internal"

    sum_res = client.get("/api/v1/events/dashboard-summary?hours=720")
    assert sum_res.status_code == 200
    assert "total_events" in sum_res.json()
    assert "time_buckets" in sum_res.json()

    # /metrics exposes Prometheus text format
    m_res = client.get("/metrics")
    assert m_res.status_code == 200
    assert "veridox_http_requests_total" in m_res.text

    # Logout clears cookies
    out_res = client.post("/api/v1/auth/logout", json={})
    assert out_res.status_code == 200
    assert client.get("/api/v1/auth/me").status_code == 401
