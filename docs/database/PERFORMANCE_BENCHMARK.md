# Performance Benchmark Report

**Environment:** PostgreSQL 16.16 (Ubuntu 24.04 WSL2) + Python 3.12 + SQLAlchemy 2.0 (`psycopg` 3)  
**Test Database:** `veridox_test` (2,000 `audit_events`, 10 `monitoring_coverage`, 25 `refresh_sessions`, full seeded RBAC)

---

## 1. End-to-End Query & Routine Benchmarks

| Workload | Metric | Before | After | Improvement |
|---|---|---|---|---|
| **RBAC Role/Permission Lookup** (30 runs) | Avg Execution Time | `11.047 ms` | `3.930 ms` | **2.81× faster (-64.4%)** |
| | P95 Execution Time | `12.715 ms` | `5.673 ms` | **2.24× faster (-55.4%)** |
| | DB Round Trips / Call | `4` (up to `8` per request) | `1` (`0` on repeat in-session) | **-75% to -87.5%** |
| **Batch Event Ingest (50 events: 25 dup, 25 new)** (15 runs) | Avg Execution Time | `187.371 ms` | `56.646 ms` | **3.31× faster (-69.8%)** |
| | P95 Execution Time | `212.115 ms` | `59.425 ms` | **3.57× faster (-72.0%)** |
| | DB Round Trips / Batch | `52+` (`1` tail + `50` dedup + inserts) | `3` (`1` chain head + `1` batch dedup + bulk insert) | **-94.2%** |
| **System Coverage Summary** (30 runs) | Avg Execution Time | `5.707 ms` | `3.085 ms` | **1.85× faster (-45.9%)** |
| | P95 Execution Time | `7.334 ms` | `3.460 ms` | **2.12× faster (-52.8%)** |
| | DB Round Trips / Call | `2` | `1` | **-50%** |
| **Full Pytest Suite (23 baseline tests)** | Total Wall Time | `29.10 s` | `21.57 s` | **-25.9%** |

---

## 2. `EXPLAIN (ANALYZE, BUFFERS)` Plan Comparisons

### A. Audit Event Chain-Head Tail Lookup (`ORDER BY sequence_no DESC LIMIT 1`)
- **Before (`ix_audit_events_system_id`):**
  - Plan: `Limit -> Sort (top-N heapsort, 26kB) -> Index Scan using ix_audit_events_system_id`
  - Rows Scanned: `2,000`
  - Buffers: `shared hit=128`
  - Execution Time: `1.460 ms`
- **After (`ix_audit_events_system_seq_desc`):**
  - Plan: `Limit -> Index Scan using ix_audit_events_system_seq_desc` (zero sort)
  - Rows Scanned: `1`
  - Buffers: `shared hit=3` (**-97.7% buffer reads**)
  - Execution Time: `0.035 ms` (**41.7× faster**)

### B. Event Fingerprint Deduplication (50-item batch)
- **Before:** 50 separate `SELECT id FROM audit_events WHERE system_id = :sid AND event_fingerprint = :fp` round trips (`~0.818 ms` and `128` buffers each in isolation).
- **After:** 1 single `fn_find_existing_event_fingerprints(:sid, :fps)` call (`0.864 ms` total, `125` buffers total across all 50 fingerprints).
