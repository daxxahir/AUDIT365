# Database Performance Audit

**Test Dataset (`veridox_test`):** 2,000 `audit_events`, 10 `monitoring_coverage`, 25 `refresh_sessions`, full seeded RBAC.

## 1. Execution Plan Findings (`EXPLAIN (ANALYZE, BUFFERS)`)
- **Chain-Head Tail Lookup (`ORDER BY sequence_no DESC LIMIT 1`):**
  - *Before:* `Limit -> Sort (top-N heapsort, 26kB) -> Index Scan using ix_audit_events_system_id`. Scanned `2,000` rows, `128` shared buffers hit, `1.460 ms`.
  - *After (`ix_audit_events_system_seq_desc`):* `Limit -> Index Scan using ix_audit_events_system_seq_desc` (no sort). Scanned `1` row, `3` shared buffers hit (**-97.7%**), `0.035 ms` (**41.7× faster**).
- **Batch Fingerprint Deduplication:**
  - *Before:* 50 individual `SELECT id` round trips in a loop (`~0.818 ms` and `128` buffers each).
  - *After (`fn_find_existing_event_fingerprints`):* 1 set-based `= ANY(p_fingerprints)` call (`0.864 ms` total, `125` buffers total).

## 2. Measured Latency Comparison

| Operation | Before Avg / P95 | After Avg / P95 | Speedup |
|---|---|---|---|
| RBAC Lookup (`get_user_roles_and_permissions`) | `11.047 ms` / `12.715 ms` | `3.930 ms` / `5.673 ms` | **2.81×** |
| Batch Ingest (50 events: 25 dup, 25 new) | `187.371 ms` / `212.115 ms` | `56.646 ms` / `59.425 ms` | **3.31×** |
| Coverage Summary (`fn_get_system_coverage_summary`) | `5.707 ms` / `7.334 ms` | `3.085 ms` / `3.460 ms` | **1.85×** |
| Baseline Pytest Suite (23 tests) | `29.10 s` | `21.57 s` | **-25.9%** |
