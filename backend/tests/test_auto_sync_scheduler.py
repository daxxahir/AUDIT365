from __future__ import annotations

from celery.schedules import crontab
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select, text

from app.database.session import SessionLocal, engine
from app.main import app
from app.models.events import CollectionError
from app.models.organization import AuditEngagement, Client, ConnectedSystem, Connector
from app.services import sync_engine
from app.workers.schedules import CELERY_BEAT_SCHEDULE
from app.workers.tasks.maintenance import sync_all_systems_task


@pytest.fixture(autouse=True)
def clean_auto_sync_tables() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE collection_errors, collection_checkpoints, notifications, "
                "alerts, audit_events, connector_credentials, connectors, connected_systems, "
                "audit_engagements, clients, audit_access_logs, refresh_sessions, "
                "user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def _bootstrap_super_admin(client: TestClient) -> dict[str, str]:
    client.post(
        "/api/v1/auth/bootstrap",
        json={
            "email": "superadmin@veridox.internal",
            "display_name": "Super Admin",
            "password": "StrongPass!2026#",
        },
    )
    tok = client.post(
        "/api/v1/auth/login",
        json={"email": "superadmin@veridox.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    return {"Authorization": f"Bearer {tok}"}


def test_celery_beat_auto_sync_schedule_is_every_three_hours() -> None:
    entry = CELERY_BEAT_SCHEDULE["veridox-auto-sync-all-systems"]
    assert entry["task"] == "veridox.sync.all_systems"
    assert entry["schedule"] == crontab(minute=0, hour="*/3")
    assert entry["options"] == {"queue": "event_processing"}


def test_sync_all_active_systems_multi_client_and_error_isolation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = TestClient(app)
    _bootstrap_super_admin(client)

    with SessionLocal() as db:
        c1 = Client(company_name="Client Alpha", client_code="ALPHA", status="active")
        c2 = Client(company_name="Client Beta", client_code="BETA", status="active")
        c_inactive = Client(company_name="Client Inactive", client_code="INACT", status="inactive")
        db.add_all([c1, c2, c_inactive])
        db.flush()

        e1 = AuditEngagement(client_id=c1.id, title="Alpha Eng", status="active")
        e2 = AuditEngagement(client_id=c2.id, title="Beta Eng", status="active")
        e_inact = AuditEngagement(client_id=c_inactive.id, title="Inact Eng", status="active")
        db.add_all([e1, e2, e_inact])
        db.flush()

        s1 = ConnectedSystem(client_id=c1.id, engagement_id=e1.id, name="Alpha ERPNext", system_type="erpnext", status="active")
        s2 = ConnectedSystem(client_id=c2.id, engagement_id=e2.id, name="Beta Zoho", system_type="zoho_bigin", status="active")
        s3 = ConnectedSystem(client_id=c2.id, engagement_id=e2.id, name="Beta Failing REST", system_type="rest_api", status="active")
        s_inactive_sys = ConnectedSystem(client_id=c_inactive.id, engagement_id=e_inact.id, name="Inactive Client Sys", system_type="frappe", status="active")
        s_paused = ConnectedSystem(client_id=c1.id, engagement_id=e1.id, name="Paused Sys", system_type="frappe", status="inactive")
        db.add_all([s1, s2, s3, s_inactive_sys, s_paused])
        db.flush()

        db.add_all([
            Connector(client_id=c1.id, engagement_id=e1.id, system_id=s1.id, connector_type="frappe", name="Alpha Frappe", status="active"),
            Connector(client_id=c2.id, engagement_id=e2.id, system_id=s2.id, connector_type="zoho_bigin", name="Beta Zoho", status="active"),
            Connector(client_id=c2.id, engagement_id=e2.id, system_id=s3.id, connector_type="rest_api", name="Beta REST", status="active"),
            Connector(client_id=c_inactive.id, engagement_id=e_inact.id, system_id=s_inactive_sys.id, connector_type="frappe", name="Inact Frappe", status="active"),
            Connector(client_id=c1.id, engagement_id=e1.id, system_id=s_paused.id, connector_type="frappe", name="Paused Frappe", status="active"),
        ])
        db.commit()

    called_systems: list[str] = []

    def fake_sync_single(db_sess, system, connector):
        called_systems.append(system.name)
        if system.name == "Beta Failing REST":
            raise RuntimeError("Upstream timeout")
        if system.name == "Alpha ERPNext":
            return {"synced": 5, "duplicates": 1, "warnings": []}
        return {"synced": 3, "duplicates": 0, "warnings": []}

    monkeypatch.setattr(sync_engine, "sync_single_system", fake_sync_single)

    result = sync_all_systems_task.run()

    assert called_systems == ["Alpha ERPNext", "Beta Zoho", "Beta Failing REST"]
    assert result["systems_processed"] == 3
    assert result["synced"] == 8
    assert result["duplicates"] == 1
    assert len(result["failures"]) == 1
    assert result["failures"][0]["system_name"] == "Beta Failing REST"
    assert "Upstream timeout" in result["failures"][0]["error"]

    with SessionLocal() as db:
        errs = db.scalars(select(CollectionError)).all()
        assert len(errs) == 1
        assert errs[0].error_code == "AUTO_SYNC_FAILED"
        assert "Upstream timeout" in errs[0].error_message


def test_sync_all_endpoint_rbac_and_execution(monkeypatch: pytest.MonkeyPatch) -> None:
    client = TestClient(app)
    super_hdr = _bootstrap_super_admin(client)

    # Create a non-global Admin user (client-scoped)
    u_resp = client.post(
        "/api/v1/users",
        headers=super_hdr,
        json={
            "email": "clientadmin@veridox.internal",
            "display_name": "Client Admin",
            "password": "StrongPass!2026#",
            "role_names": ["Admin"],
        },
    )
    assert u_resp.status_code == 201
    admin_tok = client.post(
        "/api/v1/auth/login",
        json={"email": "clientadmin@veridox.internal", "password": "StrongPass!2026#"},
    ).json()["access_token"]
    admin_hdr = {"Authorization": f"Bearer {admin_tok}"}

    # Non-global Admin cannot trigger global sync-all
    denied = client.post("/api/v1/systems/sync-all", headers=admin_hdr)
    assert denied.status_code == 403

    monkeypatch.setattr(
        "app.api.v1.systems.sync_all_active_systems",
        lambda db: {"systems_processed": 2, "synced": 10, "duplicates": 2, "failures": []},
    )
    ok = client.post("/api/v1/systems/sync-all", headers=super_hdr)
    assert ok.status_code == 200
    assert ok.json() == {"systems_processed": 2, "synced": 10, "duplicates": 2, "failures": []}
