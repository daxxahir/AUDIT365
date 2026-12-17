# SQL Query Inventory & Classification

**Project:** VERIDOX (`company_auditlog`)  
**Database Engine:** PostgreSQL 16.16 (`psycopg` 3 + SQLAlchemy 2.0 + Alembic)  
**Audit Date:** 2026-12-17

---

## Inventory of Discovered SQL & ORM Operations

| ID | Module / Location | Classification | Original Pattern | Frequency | Migration Decision | Target Routine / Optimization |
|---|---|---|---|---|---|---|
| Q-01 | `backend/app/permissions/dependencies.py` (`get_user_roles_and_permissions`) | JOIN-heavy SELECT (4 queries via `selectinload`) | `select(UserRole)` with 3 nested `selectinload`s on every API request | Very High (every authenticated endpoint) | **Migrated to PG Function + Session Cache** | `public.fn_get_user_roles_permissions(uuid)` + `db.info["_rbac_cache"]` |
| Q-02 | `backend/app/permissions/isolation.py` (`assert_client_access`) | Repeated Multi-step SELECT | `is_global_org_role` + `get_assigned_engagement_ids` + `AuditEngagement` check (up to 6 queries) | High (client-scoped endpoints) | **Migrated to PG Function** | `public.fn_check_user_client_access(uuid, uuid)` |
| Q-03 | `backend/app/engines/event_engine.py` (`ingest_events` tail lookup) | Complex SELECT (`ORDER BY sequence_no DESC LIMIT 1`) | Unindexed `(system_id, sequence_no DESC)` sort + no concurrency lock | High (every event batch) | **Migrated to PG Function + Composite Index** | `public.fn_get_system_chain_head(uuid, boolean)` + `ix_audit_events_system_seq_desc` |
| Q-04 | `backend/app/engines/event_engine.py` (`ingest_events` dedup loop) | Repeated SELECT in Loop (N+1) | `db.scalar(select(AuditEvent.id).where(...))` inside nested `for` loop | Very High ($N$ per batch) | **Migrated to PG Function (Set-based)** | `public.fn_find_existing_event_fingerprints(uuid, text[])` |
| Q-05 | `backend/app/engines/event_engine.py` (`ingest_events` inserts) | Bulk INSERT | Individual `db.add(ev)` inside loop | High | **Optimized in Python** | `db.add_all(new_events)` |
| Q-06 | `backend/app/api/v1/auth.py` (`logout_all_sessions`) | Bulk UPDATE via SELECT + Loop | `SELECT` all active `RefreshSession` rows + Python loop `sess.revoked_at = now` | Medium | **Migrated to PG Stored Procedure** | `public.sp_revoke_user_sessions(uuid, timestamptz, OUT int)` + partial index |
| Q-07 | `backend/app/api/v1/auth.py` (`refresh_tokens` reuse detection) | Bulk UPDATE via SELECT + Loop | `SELECT` all active family sessions + Python loop `fs.revoked_at = now` | Low (security event) | **Migrated to PG Stored Procedure** | `public.sp_revoke_session_family(uuid, timestamptz, OUT int)` |
| Q-08 | `backend/app/api/v1/users.py` (`admin_reset_password`) | Bulk UPDATE via SELECT + Loop | `SELECT` all active `RefreshSession` rows + Python loop | Low | **Migrated to PG Stored Procedure** | `public.sp_revoke_user_sessions(uuid, timestamptz, OUT int)` |
| Q-09 | `backend/app/api/v1/users.py` (`list_users`, `list_roles`) | N+1 ORM Queries | `_to_user_out` in loop ($4N$ queries); `Permission` join in `list_roles` loop ($N$ queries) | Medium | **Optimized in ORM** | Bulk `selectinload` prefetching |
| Q-10 | `backend/app/api/v1/events.py` (`upsert_coverage`) | UPSERT (SELECT + INSERT/UPDATE) | `SELECT` `MonitoringCoverage` -> branch `INSERT` or `UPDATE` | Medium | **Migrated to PG Function** | `public.fn_upsert_monitoring_coverage(...)` (`ON CONFLICT`) |
| Q-11 | `backend/app/api/v1/governance.py` (`get_coverage_summary`) | Aggregate / Reporting Query | 2 separate queries (`MonitoringCoverage` rows + `COUNT(AuditEvent)`) + Python sum | Medium | **Migrated to PG Function** | `public.fn_get_system_coverage_summary(uuid)` |
| Q-12 | `backend/app/api/v1/governance.py` (`scan_anomalies`) | Reporting + Loop Commits | `SELECT AnomalyDetection` + `db.commit()` inside 3-item loop | Low/Medium | **Optimized in ORM + Index** | Single `IN` prefetch + single `db.commit()` + `ix_anomaly_detections_system_rule_created` |
| Q-13 | `backend/app/engines/configuration_engine.py` (`create_snapshot`, `compare_snapshots`) | Bulk INSERT | `db.add()` inside loops | Medium | **Optimized in Python** | `db.add_all(...)` |
| Q-14 | `backend/app/api/v1/clients.py`, `engagements.py`, `systems.py`, `audit_management.py`, `discovery.py`, `configuration.py`, `database_audit.py`, `agents.py` | Simple CRUD / Dynamic Filters | Standard single-row PK lookups (`db.get`) and filtered `select(...)` | Low–Medium | **Kept Inline (ORM)** | Supported by new partial/FK indexes (`ix_legal_holds_client_active_partial`, `ix_alerts_system_dedup_open_partial`, etc.) |
