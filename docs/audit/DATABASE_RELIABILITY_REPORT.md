# Database Reliability Report

## ACID & Concurrency Assessment
- **Hash-Chain Serialization (Remediated):** Previously, `ingest_events` read `MAX(sequence_no)` without a lock, risking duplicate `sequence_no` or broken `previous_integrity_hash` links under concurrent ingestion. Now `fn_get_system_chain_head(p_system_id, true)` acquires `pg_advisory_xact_lock(hashtext(p_system_id::text))` for the duration of the transaction.
- **Verification:** A 4-thread concurrent ingestion test (`test_stage13_pg_routines.py::test_event_chain_head_batch_dedup_and_concurrency`) produced 22 unbroken hash-chained events verified by `verify_system_integrity`.
- **Atomic Upserts:** `fn_upsert_monitoring_coverage` uses `INSERT ... ON CONFLICT ON CONSTRAINT uq_system_capability_coverage DO UPDATE`, eliminating check-then-act race conditions.
- **Legal Hold Protection (Remediated):** Added `LegalHold` check to `delete_system` in `systems.py` so `ON DELETE CASCADE` cannot wipe evidence or events while a legal hold is active.
