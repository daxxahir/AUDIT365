from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def test_health_live() -> None:
    client = TestClient(app)
    resp = client.get("/health/live")
    assert resp.status_code == 200
    assert resp.json() == {"status": "alive"}
    assert "X-Request-ID" in resp.headers


def test_health_ready_and_v1() -> None:
    client = TestClient(app)
    for path in ("/health", "/health/ready", "/api/v1/health"):
        resp = client.get(path)
        assert resp.status_code == 200, f"{path} returned {resp.status_code}: {resp.text}"
        data = resp.json()
        assert data["status"] == "ok"
        assert data["checks"]["database"] == "ok"
        assert data["checks"]["redis"] == "ok"


def test_openapi_available() -> None:
    client = TestClient(app)
    resp = client.get("/api/v1/openapi.json")
    assert resp.status_code == 200
    assert resp.json()["info"]["title"] == "AUDIT360"
