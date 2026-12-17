from __future__ import annotations

import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, text

from app.config.settings import get_settings
from app.core.redis_client import get_redis_client
from app.core.security import decrypt_connector_secret, encrypt_connector_secret
from app.database.session import SessionLocal, engine
from app.engines.event_engine import ingest_events, verify_system_integrity
from app.models.discovery import DiscoveredObject, DiscoveryJob
from app.models.events import MonitoringCoverage
from app.models.identity import InternalUser, RefreshSession, Role, UserRole
from app.models.organization import AuditEngagement, Client, ConnectedSystem, EngagementAssignment
from app.permissions.dependencies import get_user_roles_and_permissions, seed_rbac
from app.schemas.events import EventIngestItem
from app.workers.tasks.maintenance import cleanup_expired_sessions_task, prune_old_discovery_objects_task


@pytest.fixture(autouse=True)
def clean_db() -> None:
    with engine.begin() as conn:
        conn.execute(
            text(
                "TRUNCATE TABLE audit_events, monitoring_coverage, connected_systems, "
                "engagement_assignments, audit_engagements, clients, audit_access_logs, "
                "refresh_sessions, user_roles, role_permissions, permissions, roles, internal_users "
                "RESTART IDENTITY CASCADE"
            )
        )


def test_rbac_and_client_access_functions() -> None:
    with SessionLocal() as db:
        seed_rbac(db)
        admin = InternalUser(email="admin@t.local", display_name="Admin", password_hash="x", status="active")
        auditor = InternalUser(email="aud@t.local", display_name="Aud", password_hash="x", status="active")
        empty_role = Role(name="EmptyRole", description="No perms", is_system=False)
        db.add_all([admin, auditor, empty_role])
        db.flush()

        super_role = db.scalar(select(Role).where(Role.name == "Super Admin"))
        auditor_role = db.scalar(select(Role).where(Role.name == "Auditor"))
        assert super_role is not None and auditor_role is not None
        db.add(UserRole(user_id=admin.id, role_id=super_role.id))
        db.add(UserRole(user_id=auditor.id, role_id=auditor_role.id))
        db.add(UserRole(user_id=auditor.id, role_id=empty_role.id))

        c1 = Client(client_code="C1", company_name="Client 1", status="active", created_by_id=admin.id)
        c2 = Client(client_code="C2", company_name="Client 2", status="active", created_by_id=admin.id)
        db.add_all([c1, c2])
        db.flush()

        e1 = AuditEngagement(client_id=c1.id, engagement_type="continuous", title="Eng 1", status="active", created_by_id=admin.id)
        db.add(e1)
        db.flush()
        db.add(EngagementAssignment(engagement_id=e1.id, user_id=auditor.id, role_in_engagement="auditor"))
        db.commit()

        # Role with 0 permissions still returns role name
        roles, perms = get_user_roles_and_permissions(db, auditor.id)
        assert "Auditor" in roles and "EmptyRole" in roles
        assert "clients.read" in perms

        # Non-existent user returns empty
        no_roles, no_perms = get_user_roles_and_permissions(db, uuid.uuid4())
        assert no_roles == [] and no_perms == set()

        # Client access function
        assert db.scalar(text("SELECT public.fn_check_user_client_access(:u, :c)"), {"u": admin.id, "c": c2.id}) is True
        assert db.scalar(text("SELECT public.fn_check_user_client_access(:u, :c)"), {"u": auditor.id, "c": c1.id}) is True
        assert db.scalar(text("SELECT public.fn_check_user_client_access(:u, :c)"), {"u": auditor.id, "c": c2.id}) is False
        assert db.scalar(text("SELECT public.fn_check_user_client_access(:u, :c)"), {"u": auditor.id, "c": uuid.uuid4()}) is False


def test_event_chain_head_batch_dedup_and_concurrency() -> None:
    with SessionLocal() as db:
        u = InternalUser(email="u@t.local", display_name="U", password_hash="x", status="active")
        db.add(u)
        db.flush()
        c = Client(client_code="C3", company_name="Client 3", status="active", created_by_id=u.id)
        db.add(c)
        db.flush()
        e = AuditEngagement(client_id=c.id, engagement_type="continuous", title="E3", status="active", created_by_id=u.id)
        db.add(e)
        db.flush()
        sys_obj = ConnectedSystem(client_id=c.id, engagement_id=e.id, name="Sys", system_type="erp", hosting_model="cloud")
        db.add(sys_obj)
        db.commit()
        sys_id = sys_obj.id

        # Empty system chain head
        head = db.execute(text("SELECT head_sequence, head_hash FROM public.fn_get_system_chain_head(:sid, false)"), {"sid": sys_id}).one()
        assert head.head_sequence == 0
        assert head.head_hash == "0" * 64

        # Intra-batch duplicate + new items
        items = [
            EventIngestItem(event_type="app.create", event_category="Application Activity", event_source="test", source_event_id="dup-1"),
            EventIngestItem(event_type="app.create", event_category="Application Activity", event_source="test", source_event_id="dup-1"),
            EventIngestItem(event_type="app.update", event_category="Application Activity", event_source="test", source_event_id="uniq-2"),
        ]
        acc, dup, ids = ingest_events(db, system=sys_obj, connector_id=None, items=items)
        assert acc == 2 and dup == 1 and len(ids) == 3

        # Empty array fingerprint lookup
        empty_fps = db.execute(text("SELECT * FROM public.fn_find_existing_event_fingerprints(:sid, :fps)"), {"sid": sys_id, "fps": []}).all()
        assert empty_fps == []

    # Concurrent ingestion across 4 threads must produce a valid unbroken hash chain
    def _worker(idx: int) -> None:
        with SessionLocal() as wdb:
            s = wdb.get(ConnectedSystem, sys_id)
            assert s is not None
            ingest_events(
                wdb,
                system=s,
                connector_id=None,
                items=[
                    EventIngestItem(
                        event_type="app.update",
                        event_category="Application Activity",
                        event_source="concurrent",
                        source_event_id=f"conc-{idx}-{j}",
                    )
                    for j in range(5)
                ],
            )

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(_worker, range(4)))

    with SessionLocal() as db:
        res = verify_system_integrity(db, sys_id)
        assert res["valid"] is True
        assert res["checked"] == 22


def test_coverage_upsert_summary_and_session_revocation_sps() -> None:
    with SessionLocal() as db:
        u = InternalUser(email="s@t.local", display_name="S", password_hash="x", status="active")
        db.add(u)
        db.flush()
        c = Client(client_code="C4", company_name="Client 4", status="active", created_by_id=u.id)
        db.add(c)
        db.flush()
        e = AuditEngagement(client_id=c.id, engagement_type="continuous", title="E4", status="active", created_by_id=u.id)
        db.add(e)
        db.flush()
        sys_obj = ConnectedSystem(client_id=c.id, engagement_id=e.id, name="Sys4", system_type="erp", hosting_model="cloud")
        db.add(sys_obj)
        db.flush()

        fam1 = uuid.uuid4()
        fam2 = uuid.uuid4()
        for i in range(3):
            db.add(RefreshSession(user_id=u.id, token_hash=f"h1-{i}", family_id=fam1, expires_at=datetime.now(timezone.utc)))
        db.add(RefreshSession(user_id=u.id, token_hash="h2-0", family_id=fam2, expires_at=datetime.now(timezone.utc)))
        db.commit()

        # Empty coverage summary
        row0 = db.execute(text("SELECT * FROM public.fn_get_system_coverage_summary(:sid)"), {"sid": sys_obj.id}).one()
        assert (row0.total_capabilities, row0.verified_capabilities, row0.event_count) == (0, 0, 0)

        # Upsert insert + update with NULL gap_reason
        r1 = db.execute(
            text(
                "SELECT id, capability_key, state FROM public.fn_upsert_monitoring_coverage("
                ":cid, :eid, :sid, :cap, :st, true, true, true, true, false, NULL)"
            ),
            {"cid": c.id, "eid": e.id, "sid": sys_obj.id, "cap": "db_cdc", "st": "configured"},
        ).one()
        r2 = db.execute(
            text(
                "SELECT id, capability_key, state FROM public.fn_upsert_monitoring_coverage("
                ":cid, :eid, :sid, :cap, :st, true, true, true, true, true, NULL)"
            ),
            {"cid": c.id, "eid": e.id, "sid": sys_obj.id, "cap": "db_cdc", "st": "verified"},
        ).one()
        db.commit()
        assert r1.id == r2.id and r2.state == "verified"

        row1 = db.execute(text("SELECT * FROM public.fn_get_system_coverage_summary(:sid)"), {"sid": sys_obj.id}).one()
        assert (row1.total_capabilities, row1.verified_capabilities) == (1, 1)

        # Revoke family
        now = datetime.now(timezone.utc)
        fam_rev = db.execute(text("CALL public.sp_revoke_session_family(:fid, :now, NULL)"), {"fid": fam1, "now": now}).scalar_one()
        assert fam_rev == 3

        # Revoke remaining user sessions
        usr_rev = db.execute(text("CALL public.sp_revoke_user_sessions(:uid, :now, NULL)"), {"uid": u.id, "now": now}).scalar_one()
        assert usr_rev == 1

        # Second call returns 0
        usr_rev2 = db.execute(text("CALL public.sp_revoke_user_sessions(:uid, :now, NULL)"), {"uid": u.id, "now": now}).scalar_one()
        assert usr_rev2 == 0
        db.commit()


def test_connector_key_separation_redis_pool_and_maintenance_tasks(monkeypatch) -> None:
    # 1. Legacy secret encrypted with jwt_secret_key still decrypts after connector_encryption_key is set
    legacy_enc = encrypt_connector_secret("legacy-api-token")
    monkeypatch.setenv("CONNECTOR_ENCRYPTION_KEY", "dedicated-connector-key-32-bytes!!")
    get_settings.cache_clear()
    try:
        assert decrypt_connector_secret(legacy_enc) == "legacy-api-token"
        new_enc = encrypt_connector_secret("new-api-token")
        assert new_enc != legacy_enc
        assert decrypt_connector_secret(new_enc) == "new-api-token"
    finally:
        monkeypatch.delenv("CONNECTOR_ENCRYPTION_KEY", raising=False)
        get_settings.cache_clear()

    # 2. Shared Redis pool client
    r1 = get_redis_client()
    r2 = get_redis_client()
    assert r1.connection_pool is r2.connection_pool

    # 3. Maintenance tasks: cleanup_expired_sessions_task & prune_old_discovery_objects_task
    with SessionLocal() as db:
        u = InternalUser(email="m@t.local", display_name="M", password_hash="x", status="active")
        db.add(u)
        db.flush()
        c = Client(client_code="CM", company_name="Client M", status="active", created_by_id=u.id)
        db.add(c)
        db.flush()
        e = AuditEngagement(client_id=c.id, engagement_type="continuous", title="EM", status="active", created_by_id=u.id)
        db.add(e)
        db.flush()
        sys_obj = ConnectedSystem(client_id=c.id, engagement_id=e.id, name="SysM", system_type="erp", hosting_model="cloud")
        db.add(sys_obj)
        db.flush()

        old_dt = datetime.now(timezone.utc) - timedelta(days=45)
        db.add(RefreshSession(user_id=u.id, token_hash="old-exp", family_id=uuid.uuid4(), expires_at=old_dt))
        db.add(RefreshSession(user_id=u.id, token_hash="fresh", family_id=uuid.uuid4(), expires_at=datetime.now(timezone.utc) + timedelta(days=7)))

        for i in range(4):
            j = DiscoveryJob(
                system_id=sys_obj.id,
                status="completed",
                completeness="complete",
                object_count=1,
                started_at=datetime.now(timezone.utc) - timedelta(days=10 - i),
                completed_at=datetime.now(timezone.utc) - timedelta(days=10 - i),
            )
            db.add(j)
            db.flush()
            db.add(DiscoveredObject(
                job_id=j.id,
                system_id=sys_obj.id,
                object_type="form",
                object_key=f"form:f{i}",
                name=f"f{i}",
                properties={},
            ))
        db.commit()

    sess_res = cleanup_expired_sessions_task(retention_days=30)
    assert sess_res["deleted_sessions"] == 1

    obj_res = prune_old_discovery_objects_task(keep_latest_jobs=2)
    assert obj_res["deleted_objects"] == 2
