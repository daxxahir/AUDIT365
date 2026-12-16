from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_stage4_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE signed_integrity_checkpoints, monitoring_coverage, collection_errors, "
                "collection_checkpoints, audit_events, connector_capabilities, connector_credentials, connectors, "
                "system_environments, connected_systems, engagement_assignments, engagement_scopes, "
                "audit_engagements, client_authorizations, client_contacts, clients, "
                "audit_access_logs, refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def _setup_system(client: TestClient) -> tuple[dict[str, str], str]:
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@audit360.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@audit360.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}
    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "EV1", "company_name": "Event Corp"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Event Audit"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "engagement_id": e["id"], "name": "ERP-Main", "system_type": "erp"},
    ).json()
    return hdr, s["id"]


def test_eight_property_events_dedup_redaction_and_integrity() -> None:
    client = TestClient(app)
    hdr, sys_id = _setup_system(client)

    props = [{"property_name": f"prop_{i}", "old_value": i, "new_value": i + 1} for i in range(7)]
    props.append({"property_name": "password", "old_value": "old_secret", "new_value": "new_secret"})

    batch = {
        "system_id": sys_id,
        "events": [
            {
                "event_type": "configuration.updated",
                "event_category": "Configuration Change",
                "event_source": "frappe_connector",
                "actor_id": "admin@erp.test",
                "component_type": "DocType",
                "component_name": "Sales Order",
                "source_event_id": "src-op-8",
                "metadata": {"api_key": "raw-key-value", "module": "Selling"},
                "property_changes": props,
            }
        ],
    }

    res1 = client.post("/api/v1/events/ingest", headers=hdr, json=batch)
    assert res1.status_code == 202, res1.text
    assert res1.json()["accepted"] == 8
    assert res1.json()["duplicates"] == 0

    # Idempotent retry
    res2 = client.post("/api/v1/events/ingest", headers=hdr, json=batch)
    assert res2.status_code == 202
    assert res2.json()["accepted"] == 0
    assert res2.json()["duplicates"] == 8

    # Verify 8 independent events share one change_operation_id and secrets are redacted
    evs = client.get(f"/api/v1/events?system_id={sys_id}", headers=hdr).json()
    assert len(evs) == 8
    op_ids = {e["change_operation_id"] for e in evs}
    assert len(op_ids) == 1 and None not in op_ids
    pw_ev = next(e for e in evs if e["property_name"] == "password")
    assert pw_ev["old_value"] == "[REDACTED]"
    assert pw_ev["new_value"] == "[REDACTED]"
    assert pw_ev["metadata"]["api_key"] == "[REDACTED]"

    # Integrity verification & signed checkpoint
    ver_ok = client.get(f"/api/v1/integrity/verify/{sys_id}", headers=hdr).json()
    assert ver_ok["valid"] is True
    assert ver_ok["checked"] == 8

    cp = client.post(f"/api/v1/integrity/checkpoints/{sys_id}", headers=hdr)
    assert cp.status_code == 201
    assert cp.json()["sequence_no"] == 8

    # Simulate DB tampering -> integrity verify must detect it
    with engine.begin() as conn:
        conn.execute(text("UPDATE audit_events SET new_value = '\"tampered\"'::jsonb WHERE sequence_no = 3"))
    ver_bad = client.get(f"/api/v1/integrity/verify/{sys_id}", headers=hdr).json()
    assert ver_bad["valid"] is False
    assert ver_bad["sequence_no"] == 3


def test_checkpoints_and_coverage() -> None:
    client = TestClient(app)
    hdr, sys_id = _setup_system(client)

    cp = client.put(
        "/api/v1/checkpoints",
        headers=hdr,
        json={"system_id": sys_id, "checkpoint_type": "cursor", "cursor_value": "2026-12-14T10:00:00Z"},
    )
    assert cp.status_code == 200

    cov = client.put(
        "/api/v1/coverage",
        headers=hdr,
        json={
            "system_id": sys_id,
            "capability_key": "frappe.doctypes",
            "state": "verified",
            "supported": True,
            "authorized": True,
            "configured": True,
            "active": True,
            "verified": True,
        },
    )
    assert cov.status_code == 200
    cov_list = client.get(f"/api/v1/coverage/{sys_id}", headers=hdr).json()
    assert len(cov_list) == 1
    assert cov_list[0]["state"] == "verified"
