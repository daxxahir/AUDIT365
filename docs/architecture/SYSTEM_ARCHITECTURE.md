# VERIDOX — System Architecture

## 1. Architectural Pattern
VERIDOX is a **modular monolith** with independently running **Celery background workers**, designed for multi-client, multi-engagement continuous software auditing.

```mermaid
flowchart LR
    Browser["Browser / Next.js 15 Frontend (:3000)"] -->|"HTTPS /api/v1/*"| Nginx["Nginx Reverse Proxy (:80/:443)"]
    Nginx --> API["FastAPI Backend (:8000)"]
    API --> PG["PostgreSQL 16 (veridox_internal)"]
    API --> Redis["Redis 7 (Queue & Rate-Limit)"]
    API --> MinIO["MinIO S3 (Evidence Storage)"]
    Redis --> Worker["Celery Workers (event_processing, etc.)"]
    Worker --> PG
    Worker --> MinIO
    API -->|"Read-only + SSRF Guard"| Targets["External Systems (ERPNext, MariaDB, Zoho, SAP)"]
```

## 2. Core Subsystems

| Subsystem | Location | Responsibility |
|---|---|---|
| **API Layer** | `backend/app/api/v1/` | HTTP routing, Pydantic validation, dependency-injected RBAC & tenant isolation |
| **Permissions & Isolation** | `backend/app/permissions/` | Role-permission enforcement and client/engagement/system scoping |
| **Connector Layer** | `backend/app/connectors/` | Pluggable `BaseConnector` adapters (`frappe`, `mariadb`, `mysql`, `postgres`, `rest_api`, `zoho`, `sap`) |
| **Processing Engines** | `backend/app/engines/` | Connector-independent `event_engine` (SHA-256 chain) and `configuration_engine` (property diffs) |
| **Background Workers** | `backend/app/workers/` | Celery queues, Beat schedules, and idempotent async tasks |
| **Realtime Layer** | `backend/app/websocket/` | WebSocket connection manager for live event/alert streaming |
| **Frontend UI** | `frontend/src/` | Next.js 15 App Router UI with Cypraon theme, sticky `AppShell`, and interactive charts |
| **SDKs & Connectors** | `sdk/`, `connectors/` | Python/TypeScript SDKs and native Frappe app |

## 3. Operational Limitations
- Live external connectors (Frappe, MariaDB, Zoho, SAP) require explicit client authorization and network reachability; synthetic connector tests verify contracts locally.
- Production deployments should terminate TLS at Nginx and keep PostgreSQL, Redis, and MinIO on `veridox_internal` without host port publishing.
