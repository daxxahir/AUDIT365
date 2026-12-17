# VERIDOX — Universal Event Engine

## 1. Overview (`backend/app/engines/event_engine.py`)
The Event Engine is independent of individual connectors and processes all audit telemetry into an immutable, tamper-evident log.

## 2. Processing Pipeline
1. **Validation & Normalization**: Validates schema (`EventIngestItem`), preserves `occurred_at` separately from `observed_at`, and preserves unknown actors as `unknown`.
2. **Redaction**: Strips/masks sensitive keys (passwords, tokens, secrets) from `old_value`, `new_value`, and `metadata` prior to persistence.
3. **Deduplication**: Computes deterministic `event_fingerprint` scoped by `(system_id, event_fingerprint)` (`uq_system_event_fingerprint`).
4. **Hash Chaining**: Assigns monotonic `sequence_no` per system, links `previous_integrity_hash`, and computes SHA-256 `integrity_hash`.
5. **Checkpoints & Signed Integrity**: Updates `CollectionCheckpoint` only after durable persistence; `SignedIntegrityCheckpoint` signs chain heads for tamper verification (`/api/v1/integrity/verify/{system_id}`).
6. **Coverage Tracking**: Records `MonitoringCoverage` state (`supported`, `authorized`, `configured`, `active`, `verified`, `gap_reason`).
