from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_stage6_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE configuration_diffs, configuration_comparisons, configuration_snapshot_items, configuration_snapshots, "
                "discovered_objects, discovery_jobs, "
                "signed_integrity_checkpoints, monitoring_coverage, collection_errors, "
                "collection_checkpoints, audit_events, connector_capabilities, connector_credentials, connectors, "
                "system_environments, connected_systems, engagement_assignments, engagement_scopes, "
                "audit_engagements, client_authorizations, client_contacts, clients, "
                "audit_access_logs, refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def _setup_sys(client: TestClient) -> tuple[dict[str, str], str]:
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@audit360.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@audit360.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}
    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "CFG1", "company_name": "Config Corp"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "Config Audit"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "engagement_id": e["id"], "name": "ERP-Config", "system_type": "erp"},
    ).json()
    return hdr, s["id"]


def test_eight_property_snapshot_comparison() -> None:
    client = TestClient(app)
    hdr, sys_id = _setup_sys(client)

    snap1 = client.post(
        "/api/v1/snapshots",
        headers=hdr,
        json={
            "system_id": sys_id,
            "snapshot_type": "initial_baseline",
            "completeness": "complete",
            "components": [
                {
                    "component_key": "field:Sales Order.customer",
                    "component_type": "DocField",
                    "component_name": "Sales Order.customer",
                    "properties": {
                        "label": "Customer",
                        "reqd": 1,
                        "read_only": 0,
                        "hidden": 0,
                        "unique": 0,
                        "no_copy": 0,
                        "length": 140,
                        "permlevel": 0,
                    },
                }
            ],
        },
    ).json()

    snap2 = client.post(
        "/api/v1/snapshots",
        headers=hdr,
        json={
            "system_id": sys_id,
            "snapshot_type": "manual",
            "completeness": "complete",
            "components": [
                {
                    "component_key": "field:Sales Order.customer",
                    "component_type": "DocField",
                    "component_name": "Sales Order.customer",
                    "properties": {
                        "label": "Client Account",
                        "reqd": 0,
                        "read_only": 1,
                        "hidden": 1,
                        "unique": 1,
                        "no_copy": 1,
                        "length": 255,
                        "permlevel": 1,
                    },
                }
            ],
        },
    ).json()

    cmp_res = client.post(
        "/api/v1/comparisons",
        headers=hdr,
        json={"system_id": sys_id, "from_snapshot_id": snap1["id"], "to_snapshot_id": snap2["id"]},
    )
    assert cmp_res.status_code == 201, cmp_res.text
    cmp_body = cmp_res.json()
    assert cmp_body["diff_count"] == 8

    evs = client.get(
        f"/api/v1/events?system_id={sys_id}&change_operation_id={cmp_body['change_operation_id']}",
        headers=hdr,
    ).json()
    assert len(evs) == 8
    assert all(e["event_category"] == "Configuration Change" for e in evs)


def test_partial_snapshot_does_not_mark_missing_as_removed() -> None:
    client = TestClient(app)
    hdr, sys_id = _setup_sys(client)

    snap1 = client.post(
        "/api/v1/snapshots",
        headers=hdr,
        json={
            "system_id": sys_id,
            "completeness": "complete",
            "components": [
                {"component_key": "comp:a", "component_type": "DocType", "component_name": "A", "properties": {"enabled": True}},
                {"component_key": "comp:b", "component_type": "DocType", "component_name": "B", "properties": {"enabled": True}},
            ],
        },
    ).json()

    snap2 = client.post(
        "/api/v1/snapshots",
        headers=hdr,
        json={
            "system_id": sys_id,
            "completeness": "partial",
            "failed_categories": ["DocType"],
            "components": [
                {"component_key": "comp:a", "component_type": "DocType", "component_name": "A", "properties": {"enabled": True}},
            ],
        },
    ).json()

    cmp_res = client.post(
        "/api/v1/comparisons",
        headers=hdr,
        json={"system_id": sys_id, "from_snapshot_id": snap1["id"], "to_snapshot_id": snap2["id"]},
    ).json()
    assert cmp_res["diff_count"] == 0
