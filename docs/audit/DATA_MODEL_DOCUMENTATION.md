# Data Model Documentation

## Core Entity Domains (44 Application Tables)

1. **Identity & RBAC:** `internal_users`, `roles`, `permissions`, `user_roles`, `role_permissions`, `refresh_sessions`, `audit_access_logs`.
   - PK: `UUID` | Unique: `internal_users.email`, `roles.name`, `permissions.code`, `refresh_sessions.token_hash`.
2. **Organization & Scope:** `clients`, `client_contacts`, `client_authorizations`, `audit_engagements`, `engagement_scopes`, `engagement_assignments`, `connected_systems`, `system_environments`, `connectors`, `connector_capabilities`, `connector_credentials`.
   - PK: `UUID` | Unique: `clients.client_code`, `uq_engagement_user`.
3. **Universal Event & Integrity Engine:** `audit_events`, `signed_integrity_checkpoints`, `collection_checkpoints`, `collection_errors`, `monitoring_coverage`.
   - PK: `UUID` | Unique: `uq_system_event_fingerprint`, `uq_collection_checkpoint`, `uq_system_capability_coverage`.
   - Hash chain: `audit_events.(system_id, sequence_no)` with `previous_integrity_hash` $\rightarrow$ `integrity_hash` (SHA-256).
4. **Discovery & Configuration:** `discovery_jobs`, `discovered_objects`, `configuration_snapshots`, `configuration_snapshot_items`, `configuration_comparisons`, `configuration_diffs`.
5. **Audit Management & Governance:** `evidence_files`, `audit_findings`, `finding_comments`, `finding_status_history`, `investigations`, `alerts`, `audit_reports`, `report_versions`, `retention_policies`, `legal_holds`, `backup_records`.
6. **Agents & AI Intelligence:** `agent_registrations`, `ai_provider_configurations`, `ai_usage_records`, `anomaly_detections`.
