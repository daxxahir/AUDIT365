# AUDIT360 Architecture and Delivery Plan

**Status:** Architecture proposal with an initial runnable foundation implemented.  
**Scope:** Multi-tenant audit platform with independent connectors, historical inventory, field-level change events, and explicit coverage reporting.

## 1. System architecture

```mermaid
flowchart LR
  subgraph Sources[Connected systems]
    Frappe[Frappe / ERPNext app]
    Agent[Local agent / SDK]
    APIs[REST APIs and webhooks]
    DB[MariaDB / MySQL / PostgreSQL audit feeds]
    Other[Future ERP / custom connectors]
  end
  Frappe -->|signed batches| Ingest
  Agent -->|mTLS / HTTPS| Ingest
  APIs -->|webhooks / polling| Ingest
  DB -->|native audit stream| Ingest
  Other -->|connector contract| Ingest
  Ingest[API gateway and ingestion service] --> Queue[(Redis queue)]
  Queue --> Normalize[Validation, redaction, normalization]
  Normalize -->|accepted events| Ledger[(PostgreSQL append-only ledger)]
  Normalize -->|inventory snapshots| Inventory[(Inventory and history)]
  Normalize --> Coverage[Coverage and connector health]
  Ledger --> Query[Query and reporting API]
  Inventory --> Query
  Coverage --> Query
  Query --> UI[React / Next.js dashboard and explorer]
  Query --> Assistant[Grounded audit assistant]
  Ledger --> Checkpoint[Hash verifier and signed checkpoints]
  Checkpoint --> Immutable[Optional immutable object storage]
```

### Service boundaries

- **Control plane:** tenants, companies, users, roles, connected systems, connector credentials, policies, and retention settings.
- **Ingestion plane:** authenticated connector endpoints, schema validation, idempotency, redaction, normalization, queueing, and dead-letter handling. Source integrations buffer and retry; ingestion acknowledges only after durable queue acceptance.
- **Audit ledger:** append-only event rows and field-level changes. App-level database roles receive insert and select permissions; no ordinary update/delete path exists.
- **Inventory service:** versioned component snapshots and structural diffs, separate from operational activity events.
- **Query API and UI:** scoped search, event detail, comparisons, coverage dashboards, exports, and alert views.
- **Integrity service:** canonical serialization, per-chain hashes, signed checkpoints, verification jobs, and immutable export integration.
- **Assistant:** natural-language query planner constrained to read-only query APIs; answers cite event IDs and state coverage limitations.

Deploy as a modular monolith for the initial release (separate packages and worker processes, one deployable backend) to keep operations tractable. Split ingestion, querying, and integrity into independently scaled services when load or isolation needs justify it. PostgreSQL is the system of record; Redis is a transient queue/cache, never the sole copy of an event.

## 2. Module-wise development plan

| Phase | Module | Main outputs | Exit condition |
|---|---|---|---|
| 1 | Identity and tenancy | Authentication, tenants, companies, users, roles, system registrations | Tenant isolation and scoped access policy are defined and implemented |
| 2 | Event engine | Canonical event schema, ingestion API, validation, idempotency, redaction, queue/retry | Connector events land durably and malformed inputs are observable |
| 3 | Inventory | Component model, snapshot API, versioning and diff engine | Added/changed/removed components are represented historically |
| 4 | Field changes | One event per changed field, transaction grouping, child-row semantics | Before/after field history is queryable without losing reversions |
| 5 | Frappe connector base | Installable Frappe app, site registration, health, signed batch delivery | Supported framework hooks report their coverage and health |
| 6 | Frappe discovery and instrumentation | DocTypes/fields, customizations, scripts, workflows, permissions, code hashes, lifecycle events | Coverage matrix, scanner, and change history are available for supported Frappe versions |
| 7 | Database auditing | MariaDB/MySQL/PostgreSQL adapters and correlation | Native audit sources capture configured operations, including out-of-app changes where available |
| 8 | API/integration connectors | Webhook, REST polling, SDK and generic connector SDK | Retry, auth, correlation, and redaction behavior is documented |
| 9 | Dashboard and explorer | KPIs, filters, event details, export, recent changes | All views are tenant-scoped and disclose data coverage |
| 10 | Integrity and security | Hash chains, checkpoint signing, verifier, immutable export, retention | Tamper checks identify chain breaks and checkpoint mismatches |
| 11 | Audit assistant | Grounded search and event citations | Answers are derived from returned event IDs and report gaps |
| 12 | Expansion | Additional ERP/custom connectors | Each connector passes the same contract and coverage reporting |

Implementation should proceed phase by phase with migrations, automated tests, connector compatibility checks, runbooks, and deployment documentation delivered alongside each module. This document does not claim the product or any phase has been implemented.

## 3. Data model and ER diagram

```mermaid
erDiagram
  TENANT ||--o{ COMPANY : owns
  TENANT ||--o{ USER : contains
  TENANT ||--o{ CONNECTED_SYSTEM : registers
  COMPANY ||--o{ CONNECTED_SYSTEM : scopes
  CONNECTED_SYSTEM ||--o{ CONNECTOR_HEALTH : reports
  CONNECTED_SYSTEM ||--o{ INVENTORY_SNAPSHOT : scanned
  INVENTORY_SNAPSHOT ||--o{ INVENTORY_COMPONENT : contains
  INVENTORY_COMPONENT ||--o{ INVENTORY_DIFF : changes
  CONNECTED_SYSTEM ||--o{ AUDIT_EVENT : emits
  AUDIT_EVENT ||--o{ FIELD_CHANGE : details
  AUDIT_EVENT ||--o{ EVENT_REFERENCE : links
  TENANT ||--o{ AUDIT_CHAIN_HEAD : chains
  AUDIT_CHAIN_HEAD ||--o{ INTEGRITY_CHECKPOINT : checkpoints
  TENANT ||--o{ API_CREDENTIAL : authorizes
  USER ||--o{ AUDIT_EVENT : performs
  TENANT ||--o{ ALERT : generates
```

### Core schema (PostgreSQL logical schema)

All tenant-owned tables include `tenant_id`; queries and foreign keys enforce tenant scope. Use UUID primary keys, UTC `timestamptz`, JSONB for connector-specific metadata, and explicit indexes for common filters. Partition high-volume `audit_event` and `field_change` tables by event time (monthly initially), retaining a stable event UUID across partitions.

| Table | Important columns and constraints |
|---|---|
| `tenant` | `id`, `name`, `status`, `created_at` |
| `company` | `id`, `tenant_id`, `name`, `external_key`, `status`; unique `(tenant_id, external_key)` |
| `app_user` | `id`, `tenant_id`, `email`, `display_name`, `status`, `auth_subject`; unique `(tenant_id,email)` |
| `role`, `user_role` | tenant-scoped role definitions and assignments; permissions expressed as explicit resource/action grants |
| `connected_system` | `id`, `tenant_id`, optional `company_id`, `name`, `application_name`, `version`, `environment`, `connector_type`, `status`, `config_redacted`, `created_at` |
| `api_credential` | `id`, `tenant_id`, `system_id`, `key_id`, `secret_hash` or external secret reference, `scopes`, `expires_at`, `revoked_at`; never store raw secrets |
| `connector_health` | `system_id`, `observed_at`, `state`, `last_success_at`, `last_error_code`, `queue_lag`, `dropped_count`, `coverage_json`, `instrumentation_version` |
| `audit_event` | Canonical event fields below; unique `(tenant_id, system_id, source_event_id)` for idempotency; immutable after insertion |
| `field_change` | `id`, `tenant_id`, `event_id`, `field_id`, `field_name`, `field_label`, `field_type`, `old_value`, `new_value`, `value_redacted`, `row_key`, `ordinal`; one row per changed field, old/new values JSONB or redacted representations |
| `event_reference` | `event_id`, `reference_type`, `reference_id`, `relation` for transaction/correlation/document links and indexed lookup |
| `inventory_snapshot` | `id`, `tenant_id`, `system_id`, `scan_id`, `started_at`, `completed_at`, `status`, `source_version`, `component_count`, `coverage_json`, `content_hash` |
| `inventory_component` | `id`, `tenant_id`, `snapshot_id`, `component_key`, `component_type`, `name`, `parent_key`, `enabled`, `metadata`, `content_hash`; unique `(snapshot_id, component_key)` |
| `inventory_diff` | `id`, `tenant_id`, `system_id`, `from_snapshot_id`, `to_snapshot_id`, `component_key`, `change_type` (added/modified/renamed/disabled/deleted), `before_json`, `after_json`, `detected_at` |
| `audit_chain_head` | `tenant_id`, `chain_scope`, `last_event_id`, `last_hash`, `sequence_no`; serialized head advancement per chain scope |
| `integrity_checkpoint` | `id`, `tenant_id`, `chain_scope`, `sequence_no`, `head_hash`, `created_at`, `signature`, `signing_key_id`, `external_receipt` |
| `alert` | `id`, `tenant_id`, `system_id`, `event_id`, `severity`, `rule_id`, `status`, `created_at`, `resolved_at` |
| `ingest_batch` | `id`, `tenant_id`, `system_id`, `source_batch_id`, `received_at`, `accepted_count`, `rejected_count`, `status`, `error_summary`; unique batch key |
| `retention_policy`, `export_job`, `admin_access_log` | Tenant/system retention rules, auditable export jobs, and privileged access records |

### Canonical `audit_event`

Required columns: `id`, `tenant_id`, `system_id`, `company_id`, `application_name`, `module`, `component_type`, `component_id`, `function_name`, `event_category`, `action_type`, `user_id`, `user_name_snapshot`, `source_ip`, `device`, `session_id`, `document_type`, `document_id`, `field_name`, `old_value`, `new_value`, `transaction_id`, `correlation_id`, `occurred_at`, `received_at`, `event_status`, `event_source`, `metadata`, `source_event_id`, `schema_version`, `previous_event_hash`, `event_hash`, `chain_sequence`. `metadata` is schema-versioned JSON and must pass secret/PII filtering rules. Values may be redacted or encrypted under policy; raw authentication material is always rejected.

Event writes are immutable. To permit parallel ingestion, chains are scoped by `(tenant_id, system_id)` and serialized through a small chain-head transaction/worker. Store both source occurrence time and platform receipt time. Preserve an out-of-order indicator; never rewrite an earlier hash to accommodate late arrival. Corrections are new linked events.

## 4. Connector architecture

Every connector implements a versioned contract:

1. `register()` exchanges an identity and declares connector capabilities and versions.
2. `health()` reports last scan/send, queue depth, errors, instrumentation version, and coverage gaps.
3. `discover()` emits one or more complete-or-partial inventory snapshots with per-category coverage.
4. `events()` sends canonical event batches with source event IDs, timestamps, and transaction/correlation IDs.
5. `acknowledge()` receives accepted, duplicate, retryable, and rejected item outcomes.
6. `upgrade()` reports compatibility and schema versions; unsupported versions fail explicitly.

Connectors buffer locally, batch efficiently, sign requests, use TLS, retry with exponential backoff and jitter, and persist a bounded local spool. The central service enforces tenant/system identity, timestamp limits, event size/rate limits, idempotency, redaction, and schema compatibility. Each event carries `event_source` and capability metadata. A coverage registry records which event families are observed, partially observed, unsupported, or disabled, plus the mechanism and known blind spots.

## 5. Frappe / ERPNext integration

Ship a dedicated Frappe app per supported Frappe major version. Its modules are:

- **Provisioning:** register site, tenant/company mapping, connector identity, health endpoint, and outbound delivery credentials from a secret manager.
- **Document events:** instrument supported document lifecycle hooks and capture per-field diffs, child-row inserts/deletes/changes/reordering, actor, document key, operation and transaction grouping. Use framework hooks and supported APIs; do not depend on private internals without an explicit version adapter.
- **Configuration inventory:** scan DocTypes, DocFields, permissions, Custom Fields, Property Setters, scripts, workflows, reports, print formats, workspaces, pages, hooks, installed apps and other accessible configuration. Store normalized metadata plus content hashes, and redact secret-bearing settings.
- **Code/config history:** periodically hash accessible app files and fixtures, record path/version/hash and diff where permitted. Never read or upload secrets. File-level scans cannot guarantee runtime execution coverage.
- **Execution monitoring:** instrument supported server scripts, whitelisted methods, hooks, scheduler and job entry points where framework APIs permit. Report observed execution families and missed paths; do not imply universal function tracing.
- **Delivery:** asynchronous queue and local spool, bounded retries, signed batches, health/coverage heartbeat, and dropped-event counters. Source application request paths should not wait on central API availability.

The coverage matrix is versioned by Frappe/ERPNext version and installation options. Native database auditing remains a separate connector: Frappe hooks alone do not see direct SQL made outside the app. Browser-side interactions such as viewing a record require explicit client instrumentation and user disclosure/configuration; they are not inferred from server document hooks.

## 6. API outline

Prefix: `/api/v1`. Authentication uses OAuth2/OIDC for people and scoped short-lived credentials or signed service identity for connectors.

| Method and path | Purpose |
|---|---|
| `POST /tenants` / `GET /me` | Tenant provisioning and identity context (administrative scope) |
| `POST /systems` / `GET /systems` / `GET /systems/{id}` | Register and inspect connected systems |
| `POST /systems/{id}/credentials:rotate` | Rotate connector credential; secret returned once or external reference recorded |
| `POST /ingest/v1/events` | Submit idempotent canonical event batches |
| `POST /ingest/v1/inventory-snapshots` | Submit snapshot manifests and component pages |
| `POST /ingest/v1/health` | Connector health, delivery and coverage heartbeat |
| `GET /events` | Filtered, paginated audit search; cursor pagination |
| `GET /events/{event_id}` | Event detail with field changes and linked references |
| `GET /systems/{id}/inventory` | Current and historical component inventory |
| `GET /systems/{id}/inventory/diffs` | Structural changes over a time range |
| `GET /coverage` | Coverage status, gaps, connector health and last-seen times |
| `GET /dashboard/summary` | Tenant-scoped dashboard aggregates |
| `POST /exports` / `GET /exports/{id}` | Asynchronous, access-logged export jobs |
| `POST /assistant/query` | Grounded query request returning answer and event references |
| `GET /integrity/checkpoints` / `POST /integrity/verify` | Checkpoints and verification results |

Search filters include system/company/module/component/DocType/form/field/function/user/action/category/time/IP/transaction/correlation, document ID, and value search where retention and redaction policy allow. Responses include `coverage_context`, pagination cursor, and event IDs. OpenAPI is generated from the API implementation and versioned with the release; this outline is not a substitute for that generated contract.

## 7. Security architecture

- Enforce tenant isolation in authorization checks, query construction, and PostgreSQL row-level security as defense in depth. Apply least privilege to application, connector, worker, migration, and audit roles.
- Store connector secrets in a secrets manager; persist only hashes, key identifiers, or external references. Redact credentials and configured sensitive fields before queueing and before persistence.
- Use TLS everywhere, short-lived scoped credentials, rotation/revocation, request signing, replay limits, and connector-level rate limits.
- Encrypt disks/backups and optionally sensitive value columns with managed keys. Define key rotation and recovery procedures.
- Ledger tables reject UPDATE/DELETE for application roles. Database owners can still tamper; hash chains and external signed checkpoints make such changes detectable, not impossible. Export signed checkpoints to independently administered immutable storage for stronger assurance.
- Canonicalize event bytes before hashing; include tenant/system/sequence/previous hash and event content. Verify continuously and on demand; alert on gaps, duplicate sequence, hash mismatch, or missing checkpoints.
- Log privileged reads, exports, credential changes, policy changes, and integrity operations. Keep audit access separate from ordinary app admin privileges.
- Define configurable retention, legal hold, deletion/anonymization workflows, backup retention, and export controls before production. Hash chaining does not by itself satisfy every legal immutability or privacy requirement.
- Protect assistant queries with the same access scope as event search, parameterized queries, allowlisted query plans, no direct SQL/tool execution, and mandatory citations to returned event IDs.

## 8. Deployment architecture

Initial production topology: reverse proxy/WAF; two or more stateless API instances; independently scaled ingestion workers; scheduler/inventory workers; PostgreSQL primary with encrypted backups and a read replica as needed; Redis HA for transient queues; object storage for signed checkpoints/exports; centralized metrics, logs and alerting. Deploy as containers with pinned images, migration jobs, health probes, resource limits, and rolling releases. Keep connector-to-platform traffic outbound-only where practical.

```mermaid
flowchart TB
  User[Users and connectors] --> Edge[WAF / TLS ingress]
  Edge --> API[API replicas]
  API --> PG[(PostgreSQL primary)]
  API --> Redis[(Redis HA)]
  Redis --> Worker[Ingestion and inventory workers]
  Worker --> PG
  Worker --> Blob[(Encrypted object storage)]
  PG --> Replica[(Read replica / backups)]
  Worker --> Obs[Metrics, logs, alerts]
  API --> Obs
```

Production sizing, RPO/RTO, residency, and retention must be set from expected event volume and operating requirements. Local development may use Docker Compose; production secrets must not be embedded in Compose files or images. Disaster recovery must include database restore plus checkpoint verification.

## 9. Proposed application folder structure

```text
audit360/
  apps/
    api/                  # FastAPI routes, auth, OpenAPI
    web/                  # React / Next.js dashboard and explorer
    worker/               # ingestion, scans, integrity, exports
  packages/
    event-schema/         # canonical schema and versioning
    audit-core/           # validation, redaction, hashing, diffing
    connector-sdk/        # connector contract, retries, signing
    query-client/         # typed API client
  connectors/
    frappe/               # separately installable Frappe app
    database/             # MariaDB, MySQL, PostgreSQL adapters
    generic-webhook/
    generic-sdk/
  migrations/
  deploy/
    compose/
    containers/
    helm/                 # add when Kubernetes is selected
  docs/
    architecture.md
    api.md
    coverage/
    operations/
  scripts/
```

## 10. Operational guarantees and limits

The platform can provide historical evidence only for events delivered by enabled and healthy instrumentation. Every system view must show connector health, last successful scan, event lag, dropped/rejected counts, coverage by event family, and known blind spots. Discovery snapshots describe accessible metadata at scan time; they do not prove that every runtime component or execution path was visible. Database-level coverage depends on native audit configuration and permissions. End-to-end completeness is therefore measured and reported, never assumed.

## 11. Decisions required before implementation

This proposal uses FastAPI, React/Next.js, PostgreSQL, Redis, Docker, a modular monolith, and an installable Frappe connector as the initial defaults. Before committing implementation, confirm deployment target and data residency, expected event volume/retention, identity provider, preferred frontend, and which Frappe versions/databases must be supported first. These choices affect migrations, security controls, and connector compatibility.
