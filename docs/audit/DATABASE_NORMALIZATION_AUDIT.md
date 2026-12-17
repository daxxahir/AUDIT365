# Database Normalization Audit

## 1. Normal Form Compliance
- **1NF (Atomic Columns):** Compliant. Scalar columns are atomic; semi-structured external payloads (`event_metadata`, `properties`, `config`) are stored as `JSONB` rather than delimited strings.
- **2NF (No Partial Dependencies):** Compliant. All tables use single-column `UUID` surrogate primary keys; junction tables (`user_roles`, `role_permissions`, `engagement_assignments`) have no non-key attributes dependent on only part of a composite key.
- **3NF / BCNF:** Mostly compliant, with **intentional controlled denormalization** for multi-tenant isolation.

## 2. Controlled Denormalization Analysis
- **Columns:** `client_id` and `engagement_id` are replicated onto `connected_systems`, `connectors`, `audit_events`, `configuration_snapshots`, `monitoring_coverage`, `evidence_files`, `audit_findings`, `investigations`, `alerts`, `audit_reports`, `legal_holds`, `retention_policies`, `agent_registrations`, and `anomaly_detections`.
- **Business & Performance Justification:** Enables single-table tenant/engagement isolation filtering (`WHERE engagement_id = ANY(...)` or `WHERE client_id = ...`) without multi-hop JOINs on high-volume `audit_events` queries.
- **Source of Truth:** `connected_systems.(client_id, engagement_id)` and `audit_engagements.client_id`.
- **Consistency Check Result:** Verified `0` mismatched rows in `veridox` (`audit_events.client_id <> connected_systems.client_id OR audit_events.engagement_id <> connected_systems.engagement_id` returned `0`).
- **Recommendation:** Maintain application-level propagation from `ConnectedSystem` at insert time; optionally enforce via composite FK `(system_id, client_id, engagement_id)` in a future major release.
