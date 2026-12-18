from __future__ import annotations

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_reporting_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE report_runs, report_schedules, report_templates, "
                "notifications, alerts, audit_findings, audit_events, connected_systems, "
                "audit_engagements, clients, audit_access_logs, refresh_sessions, "
                "user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def _bootstrap_super_admin(client: TestClient) -> dict[str, str]:
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@veridox.internal", "display_name": "Super Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@veridox.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {tok}"}


def test_default_roles_are_super_admin_and_admin_only() -> None:
    client = TestClient(app)
    hdr = _bootstrap_super_admin(client)
    roles = client.get("/api/v1/roles", headers=hdr).json()
    role_names = {r["name"] for r in roles}
    assert role_names == {"Super Admin", "Admin"}


def test_direct_system_registration_without_engagement_id() -> None:
    client = TestClient(app)
    hdr = _bootstrap_super_admin(client)
    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "DIR1", "company_name": "Direct Corp"}).json()
    sys_resp = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "name": "Direct-ERP", "system_type": "erp", "hosting_model": "cloud"},
    )
    assert sys_resp.status_code == 201
    assert sys_resp.json()["client_id"] == c["id"]


def test_cypraon_reporting_engine_templates_schedules_and_xss_safety() -> None:
    client = TestClient(app)
    hdr = _bootstrap_super_admin(client)

    # 1. Field registry & default Cypraon template
    fields = client.get("/api/v1/reports/fields", headers=hdr).json()["fields"]
    assert any(f["key"] == "client.company_name" for f in fields)

    templates = client.get("/api/v1/report-templates", headers=hdr).json()
    assert len(templates) == 1
    default_tpl = templates[0]
    assert default_tpl["is_default"] is True
    assert "Cypraon" in default_tpl["name"]

    # 2. Client + system + event
    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "REP1", "company_name": "Cypraon Client"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "name": "Prod-CRM", "system_type": "crm"},
    ).json()

    # 3. Custom template with XSS attempt is sanitized
    custom_tpl = client.post(
        "/api/v1/report-templates",
        headers=hdr,
        json={
            "client_id": c["id"],
            "name": "Custom Monthly",
            "report_type": "monthly",
            "html_template": "<html><body><h1>{{client.company_name}}</h1><script>alert(1)</script><p onload='evil()'>{{events.total}}</p></body></html>",
        },
    ).json()
    assert "<script>" not in custom_tpl["html_template"]
    assert "onload=" not in custom_tpl["html_template"]

    # 4. Generate monthly report & verify historical snapshot preservation
    run = client.post(
        "/api/v1/report-runs/generate",
        headers=hdr,
        json={"client_id": c["id"], "template_id": default_tpl["id"], "report_type": "monthly"},
    )
    assert run.status_code == 201
    run_data = run.json()
    assert run_data["status"] == "completed"
    assert "Cypraon Client" in run_data["rendered_html"]
    assert run_data["template_version"] == 1

    # Update template -> historical run still has v1 HTML
    upd = client.patch(
        f"/api/v1/report-templates/{default_tpl['id']}",
        headers=hdr,
        json={"html_template": "<html><body>Updated v2 {{client.company_name}}</body></html>"},
    )
    assert upd.status_code == 200 and upd.json()["version"] == 2
    hist = client.get(f"/api/v1/report-runs/{run_data['id']}", headers=hdr).json()
    assert hist["template_version"] == 1

    # 5. Automated schedule + idempotent run-now
    sched = client.post(
        "/api/v1/report-schedules",
        headers=hdr,
        json={"client_id": c["id"], "template_id": default_tpl["id"], "name": "Monthly Auto", "frequency": "monthly"},
    )
    assert sched.status_code == 201
    sched_id = sched.json()["id"]

    r1 = client.post(f"/api/v1/report-schedules/{sched_id}/run-now", headers=hdr).json()
    assert r1["deduplicated"] is False
    r2 = client.post(f"/api/v1/report-schedules/{sched_id}/run-now", headers=hdr).json()
    assert r2["deduplicated"] is True

    # 6. Download endpoint
    dl = client.get(f"/api/v1/report-runs/{run_data['id']}/download", headers=hdr)
    assert dl.status_code == 200
    assert "Cypraon Client" in dl.text
