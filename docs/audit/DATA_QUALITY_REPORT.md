# Data Quality Report

**Inspected Database:** `veridox` (live local development database)

## Automated Quality Checks Executed

| Check | Table | Result | Assessment |
|---|---|---|---|
| NULL or empty `email` | `internal_users` | `0` | Clean |
| Malformed `email` format | `internal_users` | `0` | Clean |
| Empty `event_type` | `audit_events` | `0` | Clean |
| Duplicate `(system_id, sequence_no)` | `audit_events` | `0` | Hash-chain sequence integrity intact |
| Denormalized `client_id` / `engagement_id` mismatch | `audit_events` vs `connected_systems` | `0` | Multi-tenant columns consistent |
| Orphan `discovered_objects` (missing `discovery_jobs`) | `discovered_objects` | `0` | Referential integrity intact |
| Expired unrevoked `refresh_sessions` | `refresh_sessions` | `0` | Clean |
| NULL `occurred_at` | `audit_events` | `8` | Expected for synthetic/discovery events (`observed_at` is `NOT NULL` and used via `COALESCE`) |

## Recommendations
- Schedule a periodic Celery maintenance task to purge expired/revoked `refresh_sessions` older than 30 days and prune superseded `discovered_objects` from old `discovery_jobs` (currently `304,362` rows / `171.7 MB`).
