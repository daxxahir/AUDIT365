from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.connectors.registry import connector_registry
from app.database.session import engine
from app.main import app


@pytest.fixture(autouse=True)
def clean_stage7_tables() -> None:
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


def test_mariadb_schema_snapshot_dml_ddl_and_binlog_gap() -> None:
    assert "mariadb" in connector_registry.list_types()
    assert "mysql" in connector_registry.list_types()

    client = TestClient(app)
    client.post(
        "/api/v1/auth/bootstrap",
        json={"email": "admin@audit360.internal", "display_name": "Admin", "password": "StrongPass!2026#"},
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@audit360.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}

    c = client.post("/api/v1/clients", headers=hdr, json={"client_code": "DB1", "company_name": "DB Corp"}).json()
    e = client.post("/api/v1/engagements", headers=hdr, json={"client_id": c["id"], "title": "DB Audit"}).json()
    s = client.post(
        "/api/v1/systems",
        headers=hdr,
        json={"client_id": c["id"], "engagement_id": e["id"], "name": "MariaDB-ERP", "system_type": "database"},
    ).json()

    snap = client.post(
        "/api/v1/database-schema/snapshots",
        headers=hdr,
        json={
            "system_id": s["id"],
            "database_name": "erp_db",
            "database_version": "11.4.2-MariaDB",
            "tables": [{"table_name": "tabSales Order", "engine": "InnoDB", "columns": [{"name": "name", "type": "varchar(140)"}]}],
        },
    )
    assert snap.status_code == 201
    assert snap.json()["table_count"] == 1

    res = client.post(
        "/api/v1/database-events",
        headers=hdr,
        json={
            "system_id": s["id"],
            "purged_log_detected": True,
            "events": [
                {
                    "operation": "UPDATE",
                    "database_name": "erp_db",
                    "table_name": "tabSales Order",
                    "actor_id": "erp_app@10.0.0.5",
                    "audit_method": "binlog_cdc",
                    "old_row": {"grand_total": 100},
                    "new_row": {"grand_total": 250},
                    "binlog_file": "mysql-bin.000012",
                    "binlog_pos": 4096,
                    "gtid": "0-1-42",
                    "source_event_id": "binlog-12-4096",
                },
                {
                    "operation": "ALTER_TABLE",
                    "database_name": "erp_db",
                    "table_name": "tabSales Order",
                    "actor_id": "dba@10.0.0.2",
                    "audit_method": "query_audit_log",
                    "sql_summary": "ALTER TABLE `tabSales Order` ADD COLUMN cf_x INT",
                    "source_event_id": "ddl-1",
                },
            ],
        },
    )
    assert res.status_code == 202
    assert res.json()["accepted"] == 2
    assert res.json()["gap_recorded"] is True

    evs = client.get(f"/api/v1/events?system_id={s['id']}&event_category=Database%20Activity", headers=hdr).json()
    assert len(evs) == 2
