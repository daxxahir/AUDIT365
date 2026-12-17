# Architectural Gap Analysis

| ID | Severity | Component | Description | Status |
|---|---|---|---|---|
| GAP-01 | **HIGH** | `systems.py` (`delete_system`) | Deleting a `ConnectedSystem` cascaded to `audit_events` & `evidence_files` without checking `LegalHold`. | **Fixed** (added `LegalHold` check) |
| GAP-02 | **HIGH** | `event_engine.py` (`ingest_events`) | Unindexed tail lookup + no lock + N+1 fingerprint `SELECT`s risked race conditions and high latency. | **Fixed** (`fn_get_system_chain_head`, `fn_find_existing_event_fingerprints`, `ix_audit_events_system_seq_desc`) |
| GAP-03 | **HIGH** | `dependencies.py`, `isolation.py` | 4–8 RBAC queries per HTTP request. | **Fixed** (`fn_get_user_roles_permissions`, `fn_check_user_client_access`, session cache) |
| GAP-04 | **HIGH** | PostgreSQL Backup/PITR | `archive_mode = off`; no WAL archiving / PITR; `pg_dump` v17 vs PG 16.16 client mismatch in WSL2. | **Open** (infra config required) |
| GAP-05 | **MEDIUM** | `clients.py`, `systems.py` | Duplicate `delete_client` and `delete_system` route definitions caused OpenAPI warnings. | **Fixed** (removed duplicates) |
| GAP-06 | **MEDIUM** | Schema Constraints | Zero `CHECK` constraints on domain invariants. | **Fixed** (`0012_schema_check_constraints`) |
| GAP-07 | **MEDIUM** | `systems.py`, `discovery.py`, `security.py` | Fernet encryption key derived from `jwt_secret_key`; rotating JWT key breaks stored connector secrets. | **Fixed** (added `CONNECTOR_ENCRYPTION_KEY` with legacy fallback in `encrypt_connector_secret`/`decrypt_connector_secret`) |
| GAP-08 | **MEDIUM** | `discovered_objects`, `refresh_sessions` | `304,362` rows (`171.7 MB`) with no archival/cleanup schedule. | **Fixed** (added `cleanup_expired_sessions_task` & `prune_old_discovery_objects_task` in `maintenance.py` & `schedules.py`) |
| GAP-09 | **LOW** | `health.py`, `auth.py` | Per-request Redis TCP connection creation instead of shared `ConnectionPool`. | **Fixed** (`app/core/redis_client.py` shared `ConnectionPool`) |
| GAP-10 | **LOW** | `conftest.py` | Hardcoded `audit360_test` DB URL fails against `veridox_test` unless overridden. | **Fixed** (resolves `TEST_DATABASE_URL` or derives `veridox_test` from `get_settings().database_url`) |
