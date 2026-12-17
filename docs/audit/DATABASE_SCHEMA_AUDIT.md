# Database Schema Audit

**Target Database:** `veridox` / `veridox_test` (PostgreSQL 16.16, 44 application tables + `alembic_version`)

## 1. Schema Health Summary
- **Primary Keys:** All 44 application tables use `UUID` primary keys (`gen_random_uuid()` / Python `uuid.uuid4()`), preventing sequential ID enumeration.
- **Timestamps:** Consistently `TIMESTAMP WITH TIME ZONE` (`timestamptz`) across all tables.
- **JSONB Usage:** Appropriate use of `JSONB` for semi-structured payloads (`event_metadata`, `old_value`, `new_value`, `properties`, `config`, `details`).
- **Constraints:**
  - *Before audit:* 0 `CHECK` constraints (beyond `NOT NULL`).
  - *Remediated (`0012_schema_check_constraints`):* Added 5 `CHECK` constraints on `audit_engagements.retention_days`, `retention_policies`, `audit_events.sequence_no`, `anomaly_detections.score`, and `audit_findings.severity`.

## 2. Table Growth & Footprint (`veridox` Live Snapshot)

| Table | Total Size | Est. Rows | Growth Profile | Notes |
|---|---|---|---|---|
| `discovered_objects` | `171.7 MB` | `304,362` | Very High (append-per-job) | Stores full object snapshots per `DiscoveryJob` |
| `audit_events` | `2.29 MB` | `967` | High (append-only hash chain) | Core immutable event log |
| `refresh_sessions` | `139 KB` | `57` | Medium | Needs periodic expired-session purge |
| `audit_access_logs` | `123 KB` | `74` | Medium-High | Append-only access audit |
| Remaining 40 tables | `8–98 KB` | `0–104` | Low–Medium | Metadata, RBAC, governance, findings |

## 3. Identified Schema Issues
- **Unindexed Foreign Keys:** 49 FKs initially lacked a leading-column index; 10 high-impact composite/partial/FK indexes were added in `0011_pg_routines_indexes`. Low-cardinality `created_by_id` FKs were intentionally left unindexed to avoid write overhead.
- **Cascade Risk:** `clients`, `audit_engagements`, and `connected_systems` use `ON DELETE CASCADE` on child audit tables (`audit_events`, `evidence_files`, `audit_findings`). Remediated `delete_system` in `systems.py` to enforce `LegalHold` checks matching `delete_client` and `delete_engagement`.
- **Archive/Retention:** `discovered_objects` has no TTL/archival job; old `DiscoveryJob` objects accumulate indefinitely.
