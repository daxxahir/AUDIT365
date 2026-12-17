# VERIDOX — Database Architecture

## 1. Engine & Migration Policy
- **Database:** PostgreSQL 16 (`psycopg` v3 driver, SQLAlchemy 2.x).
- **Migrations:** Alembic (`backend/migrations/versions/0001` through `0010`). Historical migrations are immutable.
- **Isolation:** Every tenant-scoped table carries `client_id` and/or `engagement_id` foreign keys with `ON DELETE CASCADE` (blocked by active `LegalHold` at the API layer).

## 2. Model Domain Ownership

| Domain File | Tables Owned | Purpose |
|---|---|---|
| `identity.py` | `internal_users`, `roles`, `permissions`, `user_roles`, `role_permissions`, `refresh_sessions`, `audit_access_logs` | Authentication, Argon2id hashes, RBAC, session families, access auditing |
| `organization.py` | `clients`, `client_contacts`, `client_authorizations`, `audit_engagements`, `engagement_scopes`, `engagement_assignments`, `connected_systems`, `system_environments`, `connectors`, `connector_credentials` | Multi-client hierarchy, authorizations, engagements, systems, encrypted connector secrets |
| `events.py` | `audit_events`, `collection_checkpoints`, `collection_errors`, `monitoring_coverage`, `signed_integrity_checkpoints` | Hash-chained immutable audit events, durable checkpoints, coverage state |
| `discovery.py` | `discovery_jobs`, `discovered_objects` | System schema/app/DocType discovery jobs and cataloged objects |
| `configuration.py` | `configuration_snapshots`, `configuration_snapshot_items`, `configuration_comparisons`, `configuration_property_diffs` | Deterministic snapshots and property-level diffs |
| `audit_management.py` | `evidence_files`, `audit_findings`, `finding_status_history`, `finding_comments`, `investigations`, `alerts`, `audit_reports`, `report_versions` | Case management, evidence, findings, investigations, alerts, versioned reports |
| `governance.py` | `retention_policies`, `legal_holds`, `backup_verifications` | Retention enforcement, deletion holds, backup integrity logs |
| `agents.py` | `monitoring_agents` | Windows/Linux monitoring agent registrations & heartbeats |
| `ai.py` | `ai_provider_configurations`, `ai_usage_records`, `anomaly_detections` | AI provider allowlist, usage metering, anomaly detections |
