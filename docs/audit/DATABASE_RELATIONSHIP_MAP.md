# Database Relationship Map

```mermaid
erDiagram
    INTERNAL_USERS ||--o{ USER_ROLES : has
    ROLES ||--o{ USER_ROLES : assigned
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : included_in
    INTERNAL_USERS ||--o{ REFRESH_SESSIONS : owns
    INTERNAL_USERS ||--o{ AUDIT_ACCESS_LOGS : generates

    CLIENTS ||--o{ CLIENT_CONTACTS : has
    CLIENTS ||--o{ CLIENT_AUTHORIZATIONS : has
    CLIENTS ||--o{ AUDIT_ENGAGEMENTS : has
    AUDIT_ENGAGEMENTS ||--o{ ENGAGEMENT_SCOPES : defines
    AUDIT_ENGAGEMENTS ||--o{ ENGAGEMENT_ASSIGNMENTS : assigns
    INTERNAL_USERS ||--o{ ENGAGEMENT_ASSIGNMENTS : assigned_to

    AUDIT_ENGAGEMENTS ||--o{ CONNECTED_SYSTEMS : monitors
    CONNECTED_SYSTEMS ||--o{ SYSTEM_ENVIRONMENTS : has
    CONNECTED_SYSTEMS ||--o{ CONNECTORS : uses
    CONNECTORS ||--o{ CONNECTOR_CREDENTIALS : stores
    CONNECTORS ||--o{ CONNECTOR_CAPABILITIES : declares

    CONNECTED_SYSTEMS ||--o{ AUDIT_EVENTS : emits
    CONNECTED_SYSTEMS ||--o{ SIGNED_INTEGRITY_CHECKPOINTS : signs
    CONNECTED_SYSTEMS ||--o{ MONITORING_COVERAGE : tracks
    CONNECTED_SYSTEMS ||--o{ DISCOVERY_JOBS : runs
    DISCOVERY_JOBS ||--o{ DISCOVERED_OBJECTS : produces

    CONNECTED_SYSTEMS ||--o{ CONFIGURATION_SNAPSHOTS : captures
    CONFIGURATION_SNAPSHOTS ||--o{ CONFIGURATION_SNAPSHOT_ITEMS : contains
    CONNECTED_SYSTEMS ||--o{ CONFIGURATION_COMPARISONS : compares
    CONFIGURATION_COMPARISONS ||--o{ CONFIGURATION_DIFFS : yields

    CONNECTED_SYSTEMS ||--o{ AUDIT_FINDINGS : has
    AUDIT_FINDINGS ||--o{ FINDING_COMMENTS : has
    AUDIT_FINDINGS ||--o{ FINDING_STATUS_HISTORY : tracks
    CONNECTED_SYSTEMS ||--o{ EVIDENCE_FILES : stores
    AUDIT_ENGAGEMENTS ||--o{ AUDIT_REPORTS : produces
    AUDIT_REPORTS ||--o{ REPORT_VERSIONS : versions
    CLIENTS ||--o{ LEGAL_HOLDS : enforces
    CLIENTS ||--o{ RETENTION_POLICIES : governs
```

## Referential Integrity & Delete Rules
- **Identity/Audit Trails:** `audit_access_logs.user_id`, `audit_events.connector_id`, `finding_comments.author_id`, and `created_by_id` FKs use `ON DELETE SET NULL` to preserve audit history.
- **Tenant Hierarchy:** `clients` $\rightarrow$ `audit_engagements` $\rightarrow$ `connected_systems` $\rightarrow$ child tables use `ON DELETE CASCADE`, protected at the API layer by `LegalHold` checks (`clients.py`, `engagements.py`, and now `systems.py`).
