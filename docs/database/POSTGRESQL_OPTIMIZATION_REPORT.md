# PostgreSQL Optimization Report

**Project:** VERIDOX (`company_auditlog`)  
**Target Database:** PostgreSQL 16.16  
**Alembic Revision:** `0011_pg_routines_indexes` (`backend/migrations/versions/0011_postgres_routines_and_indexes.py`)

---

## Executive Summary

An end-to-end audit of `backend/app/` identified N+1 query loops, redundant RBAC lookups per HTTP request, unindexed sort/filter paths on `audit_events`, Python-side row-by-row session revocation loops, and non-atomic upsert patterns.

We implemented **6 PostgreSQL Functions**, **2 PostgreSQL Stored Procedures** (all `SECURITY INVOKER`), **10 composite/partial/FK indexes**, **session-scoped RBAC caching**, and **SQLAlchemy connection pooling** (`pool_size=10`, `max_overflow=20`, `pool_recycle=1800`).

### Key Measured Results (`veridox_test`, 2,000-event dataset)
- **Event Chain Tail Lookup (`EXPLAIN ANALYZE`):** `1.460 ms` / `128` buffers / `2,000` rows scanned $\rightarrow$ **`0.035 ms` / `3` buffers / `1` row scanned** (**41.7× faster**, **97.7% fewer buffer reads**).
- **Batch Event Ingestion (50 events: 25 duplicate, 25 new):** `187.371 ms` avg (`212.115 ms` P95) $\rightarrow$ **`56.646 ms` avg (`59.425 ms` P95)** (**3.31× faster**, **69.8% latency reduction**).
- **RBAC Role & Permission Resolution:** `11.047 ms` avg (`12.715 ms` P95) $\rightarrow$ **`3.930 ms` avg (`5.673 ms` P95)** (**2.81× faster**, **64.4% latency reduction**; `0 ms` on repeat in-request calls).
- **System Coverage Summary:** `5.707 ms` avg (`7.334 ms` P95) $\rightarrow$ **`3.085 ms` avg (`3.460 ms` P95)** (**1.85× faster**).

---

## Migrated Queries & Rationale

1. **`get_user_roles_and_permissions`** (`backend/app/permissions/dependencies.py`)
   - **Original:** 4 separate `selectinload` ORM queries on every authenticated request, often called twice per request.
   - **New:** `public.fn_get_user_roles_permissions(uuid)` + `db.info["_rbac_cache"]`.
   - **Status:** Verified via `test_stage2_auth_rbac.py` and `test_stage13_pg_routines.py`.

2. **`assert_client_access`** (`backend/app/permissions/isolation.py`)
   - **Original:** Up to 6 round trips (`is_global_org_role` + `get_assigned_engagement_ids` + `AuditEngagement` check).
   - **New:** `public.fn_check_user_client_access(uuid, uuid)`.
   - **Status:** Verified via `test_stage3_org_isolation.py` and `test_stage13_pg_routines.py`.

3. **`ingest_events` Chain Head & Deduplication** (`backend/app/engines/event_engine.py`)
   - **Original:** Unindexed `ORDER BY sequence_no DESC LIMIT 1` without lock + $N$ separate `SELECT`s for `event_fingerprint` inside nested loops.
   - **New:** `public.fn_get_system_chain_head(uuid, boolean)` (with `pg_advisory_xact_lock`) + `public.fn_find_existing_event_fingerprints(uuid, text[])` + `db.add_all(...)` + `ix_audit_events_system_seq_desc`.
   - **Note:** SHA-256 `canonical_json` hashing remains in Python to preserve exact byte-for-byte compatibility with `verify_system_integrity`.
   - **Status:** Verified via `test_stage4_event_engine.py` and 4-thread concurrency test in `test_stage13_pg_routines.py`.

4. **Session Family & User Session Revocation** (`backend/app/api/v1/auth.py`, `backend/app/api/v1/users.py`)
   - **Original:** `SELECT` all active `RefreshSession` rows into Python and update one-by-one in a loop.
   - **New:** `CALL public.sp_revoke_user_sessions(...)` and `CALL public.sp_revoke_session_family(...)` backed by `ix_refresh_sessions_user_active_partial`.
   - **Status:** Verified via `test_stage2_auth_rbac.py` and `test_stage13_pg_routines.py`.

5. **Monitoring Coverage Upsert & Summary** (`backend/app/api/v1/events.py`, `backend/app/api/v1/governance.py`)
   - **Original:** `SELECT` then `INSERT`/`UPDATE` for upsert; 2 separate queries + Python loop for summary.
   - **New:** `public.fn_upsert_monitoring_coverage(...)` and `public.fn_get_system_coverage_summary(uuid)`.
   - **Status:** Verified via `test_stage4_event_engine.py`, `test_stage10_governance.py`, and `test_stage13_pg_routines.py`.

---

## Indexes Added

| Index Name | Table | Definition | Purpose |
|---|---|---|---|
| `ix_audit_events_system_seq_desc` | `audit_events` | `(system_id, sequence_no DESC)` | O(log N) chain-head lookup |
| `ix_audit_events_system_source_occurred` | `audit_events` | `(system_id, event_source, occurred_at DESC)` | Frappe checkpoint seeding |
| `ix_audit_events_client_occurred` | `audit_events` | `(client_id, occurred_at DESC)` | Client-scoped event timelines |
| `ix_legal_holds_client_active_partial` | `legal_holds` | `(client_id) WHERE active = true` | Fast active legal hold checks |
| `ix_refresh_sessions_user_active_partial` | `refresh_sessions` | `(user_id) WHERE revoked_at IS NULL` | Fast active session revocation |
| `ix_alerts_system_dedup_open_partial` | `alerts` | `(system_id, dedup_key) WHERE status = 'open'` | Fast alert deduplication |
| `ix_anomaly_detections_system_rule_created` | `anomaly_detections` | `(system_id, rule_code, created_at DESC)` | Anomaly scan lookups |
| `ix_finding_comments_finding_id` | `finding_comments` | `(finding_id)` | FK index |
| `ix_finding_status_history_finding_id` | `finding_status_history` | `(finding_id)` | FK index |
| `ix_report_versions_report_id` | `report_versions` | `(report_id)` | FK index |
