from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.database.session import engine
from app.main import app
from app.models.events import AuditEvent
from app.models.organization import ClientContact
from app.services.reporting_engine import (
    DEFAULT_CYPRAON_HTML_TEMPLATE,
    REPORT_FIELD_REGISTRY,
    render_report_html,
    sanitize_html_template,
)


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


_FORBIDDEN_SAMPLE_STRINGS = (
    "dpdp",
    "healthtech",
    "arogyapulse",
    "dpbi",
    "abdm",
    "icmr",
    "cert-in",
    "soleosenergy",
    "ropa",
)

_VERBATIM_CYPRAON_METADATA = (
    "CYPRAON",
    "DRIVE . SECURE . SCALE .",
    "info@cypraon.com",
    "+91 75758 49684",
    "CIN: U62099GJ2026PTC177568",
    "Registered Office: B-301, Shikhar Shantim, Opp. Happy Heights, Ghuma, Ahmedabad, Gujarat - 380058",
    "www.cypraon.com",
)

_ORIGINAL_24_FIELD_KEYS = {
    "client.company_name",
    "client.client_code",
    "client.status",
    "client.primary_contact",
    "period.label",
    "period.start",
    "period.end",
    "report.generated_at",
    "report.type",
    "report.template_version",
    "report.ref_id",
    "report.status",
    "systems.total",
    "systems.active",
    "events.total",
    "events.integrity_status",
    "alerts.total",
    "alerts.open",
    "alerts.critical",
    "findings.total",
    "findings.open",
    "findings.resolved",
    "summary.executive",
    "summary.recommendations",
}

_ADDITIVE_FIELD_KEYS = {
    "client.legal_name",
    "client.industry",
    "client.registration_number",
    "client.risk_classification",
    "events.latest_sequence",
    "events.latest_hash",
    "systems.connectors_total",
}


def _normalize_visible_text(html_text: str) -> str:
    without_style = re.sub(r"<style\b[^>]*>.*?</style>", " ", html_text, flags=re.IGNORECASE | re.DOTALL)
    without_tags = re.sub(r"<[^>]+>", " ", without_style)
    return re.sub(r"\s+", " ", without_tags).strip()


def _get_default_one_page_template(client: TestClient, hdr: dict[str, str]) -> dict:
    templates = client.get("/api/v1/report-templates", headers=hdr).json()
    for tpl in templates:
        if tpl["name"] == "Cypraon 1-Page Executive Audit Report":
            return tpl
    return templates[0]


def _find_headless_browser() -> str | None:
    candidates = [
        shutil.which("msedge"),
        shutil.which("chrome"),
        shutil.which("chromium"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for path in candidates:
        if path and os.path.isfile(path):
            return path
    return None


def _pdf_page_count(pdf_bytes: bytes) -> int:
    count_match = re.search(rb"/Type\s*/Pages\b[^>]*?/Count\s+(\d+)", pdf_bytes, flags=re.DOTALL)
    if not count_match:
        count_match = re.search(rb"/Count\s+(\d+)[^>]*?/Type\s*/Pages\b", pdf_bytes, flags=re.DOTALL)
    if count_match:
        return int(count_match.group(1))
    return len(re.findall(rb"/Type\s*/Page\b(?!s)", pdf_bytes))


def test_default_template_sanitization_preserves_inline_svgs_and_blocks_xss() -> None:
    sanitized = sanitize_html_template(DEFAULT_CYPRAON_HTML_TEMPLATE)
    assert sanitized == DEFAULT_CYPRAON_HTML_TEMPLATE

    lowered = sanitized.lower()
    assert "<svg" in lowered
    assert "<path" in lowered
    assert "<lineargradient" in lowered
    assert "<circle" in lowered
    assert "/images/" not in lowered
    assert "<script" not in lowered
    assert "<iframe" not in lowered
    assert "javascript:" not in lowered
    assert not re.search(r"\son[a-z]+\s*=", sanitized, flags=re.IGNORECASE)

    # Untrusted XSS payloads are stripped while valid inline SVG elements survive
    dirty = (
        '<div><svg viewBox="0 0 10 10"><linearGradient id="g"/><path d="M0 0"/><circle cx="5" cy="5" r="2"/></svg>'
        '<script>alert(1)</script><iframe src="https://evil.test"></iframe>'
        '<a href="javascript:alert(2)" onclick="evil()">bad</a></div>'
    )
    cleaned = sanitize_html_template(dirty)
    assert "<svg" in cleaned and "<path" in cleaned and "<circle" in cleaned
    assert "<script" not in cleaned.lower()
    assert "<iframe" not in cleaned.lower()
    assert "onclick=" not in cleaned.lower()
    assert "javascript:" not in cleaned.lower()


def test_zero_dpdp_healthtech_leakage_and_verbatim_cypraon_metadata() -> None:
    tpl_lower = DEFAULT_CYPRAON_HTML_TEMPLATE.lower()
    for term in _FORBIDDEN_SAMPLE_STRINGS:
        assert term not in tpl_lower, f"Forbidden sample string {term!r} found in DEFAULT_CYPRAON_HTML_TEMPLATE"

    client = TestClient(app)
    hdr = _bootstrap_super_admin(client)
    default_tpl = _get_default_one_page_template(client, hdr)

    c = client.post(
        "/api/v1/clients",
        headers=hdr,
        json={"client_code": "META1", "company_name": "Meridian Precision Systems Ltd", "status": "active"},
    ).json()
    run = client.post(
        "/api/v1/report-runs/generate",
        headers=hdr,
        json={"client_id": c["id"], "template_id": default_tpl["id"], "report_type": "monthly"},
    )
    assert run.status_code == 201
    rendered_html = run.json()["rendered_html"]
    rendered_lower = rendered_html.lower()

    for term in _FORBIDDEN_SAMPLE_STRINGS:
        assert term not in rendered_lower, f"Forbidden sample string {term!r} found in rendered HTML"

    visible_text = _normalize_visible_text(rendered_html)
    for snippet in _VERBATIM_CYPRAON_METADATA:
        assert snippet in visible_text, f"Missing verbatim Cypraon metadata: {snippet!r}"

    dl = client.get(f"/api/v1/report-runs/{run.json()['id']}/download", headers=hdr)
    assert dl.status_code == 200
    dl_visible = _normalize_visible_text(dl.text)
    for snippet in _VERBATIM_CYPRAON_METADATA:
        assert snippet in dl_visible


def test_registry_additive_fields_and_table_placeholders_render_accurately() -> None:
    client = TestClient(app)
    hdr = _bootstrap_super_admin(client)

    fields_resp = client.get("/api/v1/reports/fields", headers=hdr)
    assert fields_resp.status_code == 200
    registry_keys = {f["key"] for f in fields_resp.json()["fields"]}
    assert _ORIGINAL_24_FIELD_KEYS.issubset(registry_keys)
    assert _ADDITIVE_FIELD_KEYS.issubset(registry_keys)
    assert {f["key"] for f in REPORT_FIELD_REGISTRY} == registry_keys

    c = client.post(
        "/api/v1/clients",
        headers=hdr,
        json={
            "client_code": "REG01",
            "company_name": "Apex Industrial Holdings",
            "legal_name": "Apex Industrial Holdings Private Limited",
            "industry": "Renewable Manufacturing",
            "registration_number": "U40100GJ2024PTC998877",
            "status": "active",
            "risk_classification": "high",
        },
    ).json()

    with Session(engine) as db:
        db.add(
            ClientContact(
                client_id=uuid.UUID(c["id"]),
                full_name="Asha Mehta",
                email="asha@apex.example",
                is_primary=True,
            )
        )
        db.commit()

    sys_row = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "name": "SAP-Core-01", "system_type": "erp", "hosting_model": "cloud"},
    ).json()
    conn_resp = client.post(
        "/api/v1/connectors",
        headers=hdr,
        json={"system_id": sys_row["id"], "connector_type": "frappe", "name": "Frappe Primary Connector"},
    )
    assert conn_resp.status_code == 201

    ingest = client.post(
        "/api/v1/events/ingest",
        headers=hdr,
        json={
            "system_id": sys_row["id"],
            "events": [
                {
                    "event_type": "role.permission.updated",
                    "event_category": "Configuration Change",
                    "event_source": "frappe_connector",
                    "actor_id": "usr-42",
                    "actor_name": "Rohan Patel",
                    "source_event_id": "evt-reg-1",
                }
            ],
        },
    )
    assert ingest.status_code == 202

    al = client.post(
        "/api/v1/alerts",
        headers=hdr,
        json={
            "system_id": sys_row["id"],
            "rule_code": "PRIV_ESC_01",
            "severity": "critical",
            "title": "Privileged Role Assignment Detected",
            "dedup_key": "priv-esc-01",
        },
    )
    assert al.status_code in (200, 201)

    fn_open = client.post(
        "/api/v1/findings",
        headers=hdr,
        json={
            "system_id": sys_row["id"],
            "title": "Unapproved Admin Role Grant",
            "description": "Admin role granted outside change window",
            "category": "Access Control",
            "severity": "high",
            "recommendation": "Enforce dual approval for role assignments.",
        },
    ).json()
    fn_res = client.post(
        "/api/v1/findings",
        headers=hdr,
        json={
            "system_id": sys_row["id"],
            "title": "Legacy API Token Active",
            "description": "Rotated legacy integration token",
            "category": "API Security",
            "severity": "medium",
        },
    ).json()
    client.patch(
        f"/api/v1/findings/{fn_res['id']}/status",
        headers=hdr,
        json={"status": "resolved", "note": "Token rotated"},
    )

    with Session(engine) as db:
        latest_ev = db.scalar(
            select(AuditEvent)
            .where(AuditEvent.client_id == uuid.UUID(c["id"]))
            .order_by(AuditEvent.observed_at.desc(), AuditEvent.sequence_no.desc())
            .limit(1)
        )
        assert latest_ev is not None

    default_tpl = _get_default_one_page_template(client, hdr)
    run_resp = client.post(
        "/api/v1/report-runs/generate",
        headers=hdr,
        json={"client_id": c["id"], "template_id": default_tpl["id"], "report_type": "monthly"},
    )
    assert run_resp.status_code == 201
    run_detail = client.get(f"/api/v1/report-runs/{run_resp.json()['id']}", headers=hdr).json()

    fields = run_detail["snapshot_data"]["fields"]
    assert fields["client.legal_name"] == "Apex Industrial Holdings Private Limited"
    assert fields["client.industry"] == "Renewable Manufacturing"
    assert fields["client.registration_number"] == "U40100GJ2024PTC998877"
    assert fields["client.risk_classification"] == "High"
    assert fields["systems.total"] == "1"
    assert fields["systems.connectors_total"] == "1"
    assert fields["events.total"] == "1"
    assert fields["events.latest_sequence"] == str(latest_ev.sequence_no)
    assert fields["events.latest_hash"] == latest_ev.integrity_hash[:12]
    alerts_list = run_detail["snapshot_data"]["alerts"]
    assert int(fields["alerts.total"]) >= 1
    assert fields["alerts.total"] == str(len(alerts_list))
    assert fields["alerts.open"] == str(sum(1 for a in alerts_list if a["status"] == "open"))
    assert fields["alerts.critical"] == str(sum(1 for a in alerts_list if a["severity"] == "critical"))
    assert int(fields["alerts.critical"]) >= 1
    assert fields["findings.total"] == "2"
    assert fields["findings.open"] == "1"
    assert fields["findings.resolved"] == "1"

    rendered = run_detail["rendered_html"]
    assert not re.search(r"\{\{[^}]+\}\}", rendered), "Unreplaced template placeholders remained in rendered HTML"
    assert "Apex Industrial Holdings" in rendered
    assert "SAP-Core-01" in rendered
    assert "role.permission.updated" in rendered
    assert "Rohan Patel" in rendered
    assert "Privileged Role Assignment Detected" in rendered
    assert "Unapproved Admin Role Grant" in rendered
    assert str(latest_ev.sequence_no) in rendered

    # Verify _pill_class info styling for registered/configured statuses
    custom_render = render_report_html(
        "<div>{{systems_table}}</div>",
        {
            "fields": {},
            "systems": [
                {
                    "name": "SysReg",
                    "system_type": "api",
                    "hosting_model": "cloud",
                    "status": "registered",
                    "connectors": "configured",
                }
            ],
            "events": [],
            "alerts": [],
            "findings": [],
        },
    )
    assert "pill-info" in custom_render


def test_system_ids_scoping_no_leak_and_single_latest_event_row() -> None:
    client = TestClient(app)
    hdr = _bootstrap_super_admin(client)
    default_tpl = _get_default_one_page_template(client, hdr)

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "SCP1", "company_name": "Scoped Corp"}).json()
    sys_a = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "name": "Sys-Alpha", "system_type": "erp"},
    ).json()
    sys_b = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "name": "Sys-Beta", "system_type": "crm"},
    ).json()

    client.post("/api/v1/connectors", headers=hdr, json={"system_id": sys_a["id"], "connector_type": "frappe", "name": "Conn-A"})
    client.post("/api/v1/connectors", headers=hdr, json={"system_id": sys_b["id"], "connector_type": "zoho_crm", "name": "Conn-B1"})
    client.post("/api/v1/connectors", headers=hdr, json={"system_id": sys_b["id"], "connector_type": "rest_api", "name": "Conn-B2"})

    client.post(
        "/api/v1/events/ingest",
        headers=hdr,
        json={
            "system_id": sys_a["id"],
            "events": [
                {
                    "event_type": "alpha.config.change",
                    "event_category": "Configuration Change",
                    "event_source": "frappe",
                    "actor_name": "Alpha Actor",
                    "source_event_id": "alpha-1",
                }
            ],
        },
    )
    client.post(
        "/api/v1/events/ingest",
        headers=hdr,
        json={
            "system_id": sys_b["id"],
            "events": [
                {
                    "event_type": "beta.first.event",
                    "event_category": "Application Activity",
                    "event_source": "zoho_crm",
                    "actor_name": "Beta Actor 1",
                    "source_event_id": "beta-1",
                },
                {
                    "event_type": "beta.latest.event",
                    "event_category": "Security Events",
                    "event_source": "rest_api",
                    "actor_name": "Beta Actor 2",
                    "source_event_id": "beta-2",
                },
            ],
        },
    )

    # Make observed_at deterministic: ensure sys_b's second event is strictly newest
    now = datetime.now(timezone.utc)
    with Session(engine) as db:
        ev_alpha = db.scalar(select(AuditEvent).where(AuditEvent.system_id == uuid.UUID(sys_a["id"])))
        ev_betas = db.scalars(
            select(AuditEvent)
            .where(AuditEvent.system_id == uuid.UUID(sys_b["id"]))
            .order_by(AuditEvent.sequence_no.asc())
        ).all()
        assert ev_alpha is not None and len(ev_betas) == 2
        ev_alpha.observed_at = now - timedelta(minutes=10)
        ev_betas[0].observed_at = now - timedelta(minutes=5)
        ev_betas[1].observed_at = now - timedelta(minutes=1)
        db.commit()
        db.refresh(ev_alpha)
        db.refresh(ev_betas[1])
        expected_alpha_seq = str(ev_alpha.sequence_no)
        expected_alpha_hash = ev_alpha.integrity_hash[:12]
        expected_beta_seq = str(ev_betas[1].sequence_no)
        expected_beta_hash = ev_betas[1].integrity_hash[:12]

    client.post(
        "/api/v1/alerts",
        headers=hdr,
        json={"system_id": sys_a["id"], "rule_code": "A_RULE", "severity": "high", "title": "Alpha Alert", "dedup_key": "a-1"},
    )
    client.post(
        "/api/v1/alerts",
        headers=hdr,
        json={"system_id": sys_b["id"], "rule_code": "B_RULE", "severity": "critical", "title": "Beta Alert", "dedup_key": "b-1"},
    )
    client.post(
        "/api/v1/findings",
        headers=hdr,
        json={"system_id": sys_a["id"], "title": "Alpha Finding", "description": "desc", "category": "Config", "severity": "medium"},
    )
    client.post(
        "/api/v1/findings",
        headers=hdr,
        json={"system_id": sys_b["id"], "title": "Beta Finding", "description": "desc", "category": "Auth", "severity": "high"},
    )

    # 1. Non-matching UUID must yield zero data (no client-wide leak)
    non_matching = str(uuid.uuid4())
    r_none = client.post(
        "/api/v1/report-runs/generate",
        headers=hdr,
        json={"client_id": c["id"], "template_id": default_tpl["id"], "report_type": "monthly", "system_ids": [non_matching]},
    )
    assert r_none.status_code == 201
    snap_none = client.get(f"/api/v1/report-runs/{r_none.json()['id']}", headers=hdr).json()["snapshot_data"]
    assert snap_none["fields"]["systems.total"] == "0"
    assert snap_none["fields"]["systems.connectors_total"] == "0"
    assert snap_none["fields"]["events.total"] == "0"
    assert snap_none["fields"]["events.latest_sequence"] == "0"
    assert snap_none["fields"]["events.latest_hash"] == "N/A"
    assert snap_none["systems"] == []
    assert snap_none["events"] == []
    assert snap_none["alerts"] == []
    assert snap_none["findings"] == []

    # 2. Scoped to sys_a only
    r_alpha = client.post(
        "/api/v1/report-runs/generate",
        headers=hdr,
        json={"client_id": c["id"], "template_id": default_tpl["id"], "report_type": "monthly", "system_ids": [sys_a["id"]]},
    )
    assert r_alpha.status_code == 201
    snap_alpha = client.get(f"/api/v1/report-runs/{r_alpha.json()['id']}", headers=hdr).json()["snapshot_data"]
    assert snap_alpha["fields"]["systems.total"] == "1"
    assert snap_alpha["fields"]["systems.connectors_total"] == "1"
    assert snap_alpha["fields"]["events.total"] == "1"
    assert snap_alpha["fields"]["events.latest_sequence"] == expected_alpha_seq
    assert snap_alpha["fields"]["events.latest_hash"] == expected_alpha_hash
    assert [a["title"] for a in snap_alpha["alerts"]] == ["Alpha Alert"]
    assert [f["title"] for f in snap_alpha["findings"]] == ["Alpha Finding"]

    # 3. Unscoped across both systems -> latest_sequence and latest_hash come from the same latest row (ev_betas[1])
    r_all = client.post(
        "/api/v1/report-runs/generate",
        headers=hdr,
        json={"client_id": c["id"], "template_id": default_tpl["id"], "report_type": "monthly"},
    )
    assert r_all.status_code == 201
    snap_all = client.get(f"/api/v1/report-runs/{r_all.json()['id']}", headers=hdr).json()["snapshot_data"]
    assert snap_all["fields"]["systems.total"] == "2"
    assert snap_all["fields"]["systems.connectors_total"] == "3"
    assert snap_all["fields"]["events.total"] == "3"
    assert snap_all["fields"]["events.latest_sequence"] == expected_beta_seq
    assert snap_all["fields"]["events.latest_hash"] == expected_beta_hash


def test_adversarial_long_inputs_bounded_and_a4_single_page_pdf() -> None:
    client = TestClient(app)
    hdr = _bootstrap_super_admin(client)
    default_tpl = _get_default_one_page_template(client, hdr)

    long_company = "ADVERSARIAL_CORP_" + ("X" * 220)
    long_contact_name = "CONTACT_PERSON_" + ("Y" * 200)
    long_event_type = "evt." + ("Z" * 110)
    long_actor = "ACTOR_" + ("A" * 220)
    long_alert_title = "ALERT_TITLE_" + ("B" * 220)
    long_finding_title = "FINDING_TITLE_" + ("C" * 220)

    c = client.post(
        "/api/v1/clients",
        headers=hdr,
        json={"client_code": "ADV01", "company_name": long_company, "status": "active"},
    ).json()
    with Session(engine) as db:
        db.add(
            ClientContact(
                client_id=uuid.UUID(c["id"]),
                full_name=long_contact_name,
                email="long@adversarial.example",
                is_primary=True,
            )
        )
        db.commit()

    for idx in range(5):
        s = client.post(
            "/api/v1/systems",
            headers=hdr,
            json={"client_id": c["id"], "name": f"SYS_{idx}_" + ("S" * 60), "system_type": "erp", "hosting_model": "cloud"},
        ).json()
        client.post(
            "/api/v1/connectors",
            headers=hdr,
            json={"system_id": s["id"], "connector_type": f"connector_type_{idx}_long", "name": f"Conn-{idx}"},
        )
        client.post(
            "/api/v1/events/ingest",
            headers=hdr,
            json={
                "system_id": s["id"],
                "events": [
                    {
                        "event_type": long_event_type,
                        "event_category": "Configuration Change",
                        "event_source": "src_" + ("Q" * 90),
                        "actor_name": long_actor,
                        "source_event_id": f"adv-evt-{idx}",
                    }
                ],
            },
        )
        client.post(
            "/api/v1/alerts",
            headers=hdr,
            json={
                "system_id": s["id"],
                "rule_code": f"RULE_{idx}",
                "severity": "critical",
                "title": long_alert_title,
                "dedup_key": f"adv-al-{idx}",
            },
        )
        client.post(
            "/api/v1/findings",
            headers=hdr,
            json={
                "system_id": s["id"],
                "title": long_finding_title,
                "description": "Long adversarial description " * 20,
                "category": "Governance",
                "severity": "high",
            },
        )

    # Generate a standard normal report too so both normal and adversarial outputs are verified
    c_norm = client.post(
        "/api/v1/clients",
        headers=hdr,
        json={"client_code": "NRM01", "company_name": "Standard Precision Corp", "status": "active"},
    ).json()
    s_norm = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c_norm["id"], "name": "ERP-Prod", "system_type": "erp", "hosting_model": "cloud"},
    ).json()
    client.post(
        "/api/v1/events/ingest",
        headers=hdr,
        json={
            "system_id": s_norm["id"],
            "events": [
                {
                    "event_type": "user.login",
                    "event_category": "Authentication and Access",
                    "event_source": "erp",
                    "actor_name": "Admin User",
                    "source_event_id": "norm-evt-1",
                }
            ],
        },
    )
    norm_run = client.post(
        "/api/v1/report-runs/generate",
        headers=hdr,
        json={"client_id": c_norm["id"], "template_id": default_tpl["id"], "report_type": "monthly"},
    )
    assert norm_run.status_code == 201
    norm_html = norm_run.json()["rendered_html"]

    adv_run = client.post(
        "/api/v1/report-runs/generate",
        headers=hdr,
        json={
            "client_id": c["id"],
            "template_id": default_tpl["id"],
            "report_type": "monthly",
            "title": "Adversarial Max-Length Report",
        },
    )
    assert adv_run.status_code == 201
    adv_html = adv_run.json()["rendered_html"]

    # Deterministic server-side truncation prevents full 200+ char raw strings from blowing up layout
    assert len(adv_html) < 65_000
    assert long_company not in adv_html
    assert long_alert_title not in adv_html
    assert long_finding_title not in adv_html
    assert "…" in adv_html

    for label, rendered in (("normal", norm_html), ("adversarial", adv_html)):
        visible = _normalize_visible_text(rendered)
        assert "Registered Office: B-301, Shikhar Shantim, Opp. Happy Heights, Ghuma, Ahmedabad, Gujarat - 380058" in visible, label
        assert "www.cypraon.com" in visible, label

    # Ensure @media print never silently clips .page overflow
    print_block = re.search(r"@media\s+print\s*\{(.*?)\n\s*\}", DEFAULT_CYPRAON_HTML_TEMPLATE, flags=re.DOTALL)
    if print_block:
        page_rule = re.search(r"\.page\s*\{([^}]*)\}", print_block.group(1), flags=re.DOTALL)
        if page_rule:
            assert "overflow: hidden" not in page_rule.group(1).lower()
            assert "max-height" not in page_rule.group(1).lower()

    # Optional headless Edge/Chrome A4 --print-to-pdf verification
    browser = _find_headless_browser()
    if browser:
        with tempfile.TemporaryDirectory() as tmpdir:
            for label, html_doc in (("normal", norm_html), ("adversarial", adv_html)):
                html_file = Path(tmpdir) / f"{label}_report.html"
                pdf_file = Path(tmpdir) / f"{label}_report.pdf"
                html_file.write_text(html_doc, encoding="utf-8")

                proc = subprocess.run(
                    [
                        browser,
                        "--headless",
                        "--disable-gpu",
                        "--no-sandbox",
                        "--no-pdf-header-footer",
                        f"--print-to-pdf={pdf_file}",
                        html_file.resolve().as_uri(),
                    ],
                    capture_output=True,
                    text=True,
                    timeout=30,
                )
                assert proc.returncode == 0, f"Headless browser print-to-pdf failed ({label}): {proc.stderr}"
                assert pdf_file.is_file() and pdf_file.stat().st_size > 1000
                page_count = _pdf_page_count(pdf_file.read_bytes())
                assert page_count == 1, f"Expected 1 A4 page for {label} input, got {page_count}"

