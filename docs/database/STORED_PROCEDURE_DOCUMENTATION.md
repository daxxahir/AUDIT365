# Stored Procedure & Function Documentation

All routines are created in the `public` schema with `SECURITY INVOKER` and are managed via Alembic migration `0011_pg_routines_indexes` (`backend/migrations/versions/0011_postgres_routines_and_indexes.py`).

---

## PostgreSQL Functions

### 1. `public.fn_get_user_roles_permissions(p_user_id uuid)`
- **Language:** `sql` (`STABLE`, `SECURITY INVOKER`)
- **Returns:** `TABLE(role_name character varying, permission_code character varying)`
- **Purpose:** Resolves all assigned role names and permission codes for a user in a single JOIN query (preserving roles with zero permissions via `LEFT JOIN`).
- **Called by:** `backend/app/permissions/dependencies.py` (`get_user_roles_and_permissions`).

### 2. `public.fn_check_user_client_access(p_user_id uuid, p_client_id uuid)`
- **Language:** `sql` (`STABLE`, `SECURITY INVOKER`)
- **Returns:** `boolean`
- **Purpose:** Returns `true` if the user holds a global organization role (`Super Admin`, `Audit Manager`, or `engagements.approve` permission) or is assigned to at least one engagement for `p_client_id`.
- **Called by:** `backend/app/permissions/isolation.py` (`assert_client_access`).

### 3. `public.fn_get_system_chain_head(p_system_id uuid, p_acquire_lock boolean DEFAULT true)`
- **Language:** `plpgsql` (`VOLATILE`, `SECURITY INVOKER`)
- **Returns:** `TABLE(head_sequence bigint, head_hash character varying)`
- **Purpose:** Acquires a transaction-scoped advisory lock (`pg_advisory_xact_lock(hashtext(p_system_id::text))`) when `p_acquire_lock` is `true`, then returns the latest `(sequence_no, integrity_hash)` for `p_system_id`, or `(0, repeat('0', 64))` if the system has no events yet.
- **Called by:** `backend/app/engines/event_engine.py` (`ingest_events`).

### 4. `public.fn_find_existing_event_fingerprints(p_system_id uuid, p_fingerprints text[])`
- **Language:** `sql` (`STABLE`, `SECURITY INVOKER`)
- **Returns:** `TABLE(event_fingerprint character varying, event_id uuid)`
- **Purpose:** Performs set-based batch deduplication against `audit_events` for a given `system_id` and array of SHA-256 fingerprints.
- **Called by:** `backend/app/engines/event_engine.py` (`ingest_events`).

### 5. `public.fn_get_system_coverage_summary(p_system_id uuid)`
- **Language:** `sql` (`STABLE`, `SECURITY INVOKER`)
- **Returns:** `TABLE(total_capabilities bigint, verified_capabilities bigint, event_count bigint)`
- **Purpose:** Computes total capabilities, verified capabilities, and total ingested audit events for a system in a single database round trip.
- **Called by:** `backend/app/api/v1/governance.py` (`get_coverage_summary`).

### 6. `public.fn_upsert_monitoring_coverage(...)`
- **Parameters:** `(p_client_id uuid, p_engagement_id uuid, p_system_id uuid, p_capability_key varchar, p_state varchar, p_supported bool, p_authorized bool, p_configured bool, p_active bool, p_verified bool, p_gap_reason text)`
- **Language:** `plpgsql` (`VOLATILE`, `SECURITY INVOKER`)
- **Returns:** `TABLE(id uuid, capability_key character varying, state character varying)`
- **Purpose:** Atomically inserts or updates a `monitoring_coverage` row on `uq_system_capability_coverage` conflict.
- **Called by:** `backend/app/api/v1/events.py` (`upsert_coverage`).

---

## PostgreSQL Stored Procedures

### 7. `public.sp_revoke_user_sessions(IN p_user_id uuid, IN p_revoked_at timestamptz, OUT revoked_count integer)`
- **Language:** `plpgsql` (`SECURITY INVOKER`)
- **Purpose:** Revokes all active (`revoked_at IS NULL`) refresh sessions for `p_user_id` in a single `UPDATE` statement and returns the affected row count via `revoked_count`.
- **Called by:** `backend/app/api/v1/auth.py` (`logout_all_sessions`), `backend/app/api/v1/users.py` (`admin_reset_password`).

### 8. `public.sp_revoke_session_family(IN p_family_id uuid, IN p_revoked_at timestamptz, OUT revoked_count integer)`
- **Language:** `plpgsql` (`SECURITY INVOKER`)
- **Purpose:** Revokes all active (`revoked_at IS NULL`) refresh sessions belonging to `p_family_id` on refresh-token reuse detection.
- **Called by:** `backend/app/api/v1/auth.py` (`refresh_tokens`).
