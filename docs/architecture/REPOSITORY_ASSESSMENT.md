# VERIDOX — Repository Assessment

**Assessment Date:** 2026-12-16  
**Repository:** `f:\projects\company_auditlog` (Git branch `main` at `59183a6` + uncommitted Cypraon theme & light-mode contrast updates)

---

## 1. Existing Architecture

VERIDOX is implemented as a **modular monolith** with a Python/FastAPI backend, Next.js/React/TypeScript frontend, PostgreSQL 16 relational store, Redis 7 queue/cache broker, Celery background worker, MinIO S3-compatible object storage, and Nginx reverse proxy.

- **Backend (`backend/app/`)**: 14 FastAPI `v1` routers, SQLAlchemy 2.0 ORM across 9 domain model files, Alembic migrations (`0001`–`0010`), RBAC + client/engagement isolation layer (`permissions/`), pluggable connector registry (`connectors/`), and independent event/configuration engines (`engines/`).
- **Frontend (`frontend/src/`)**: Next.js 15 App Router with 12 routes (`/`, `/login`, `/profile`, `/clients`, `/clients/[id]`, `/engagements`, `/systems`, `/systems/[id]`, `/events`, `/admin/users`, `/admin/roles`), Cypraon color palette (`#f7fafc`, `#0f2c42`, `#145785`, `#117a8b`), sticky navbar/sidebar (`AppShell`), and interactive client-wise audit log charts (`AuditCharts`).
- **Connectors & SDKs**: Frappe/ERPNext app (`connectors/frappe/veridox_frappe`), MariaDB/MySQL connector, enterprise connectors (PostgreSQL, REST, Zoho, SAP), and Python/TypeScript SDKs (`sdk/`).

---

## 2. Current Project Structure Summary

| Area | Current State | Notes |
|---|---|---|
| `backend/app/api/v1/` | 14 flat router modules | Working; `health`, `auth`, `users`, `clients`, `engagements`, `systems`, `events`, `discovery`, `configuration`, `database_audit`, `monitoring_engines`, `audit_management`, `governance`, `agents`. |
| `backend/app/models/` | 9 domain model files | Cleanly split (`identity`, `organization`, `events`, `discovery`, `configuration`, `audit_management`, `governance`, `agents`, `ai`). |
| `backend/app/connectors/` | `base.py`, `registry.py`, `frappe.py`, `mariadb.py`, `enterprise.py` | Implements shared `BaseConnector` contract and `connector_registry`. |
| `backend/app/engines/` | `event_engine.py`, `configuration_engine.py` | Independent of connectors; handles deduplication, redaction, SHA-256 hash chaining, and snapshot diffs. |
| `backend/app/workers/` | `celery_app.py` only | Minimal Celery app; needs structured queue registry, schedules, and task modules. |
| `backend/app/websocket/` | `__init__.py` only | Needs WebSocket connection manager for real-time event/alert streaming. |
| `backend/migrations/` | `0001` through `0010` | All 10 migrations applied cleanly to PostgreSQL 16. |
| `frontend/src/` | `app/`, `components/`, `layouts/`, `services/`, `utils/`, `styles/` | Working 12-page Next.js 15 UI; domain types/constants can be centralized in `types/` and `constants/`. |
| `docs/` | `architecture.md`, `deployment/windows-production.md` | Missing dedicated `docs/architecture/*`, `docs/database/*`, `docs/security/*`, `docs/connectors/*`, `docs/monitoring/*`, `docs/testing/*`. |

---

## 3. Existing Working Features (Preserved)

1. **Identity & RBAC**: Argon2id password hashing, 12-char complexity policy, JWT access + rotating refresh token families with reuse detection, account lockout, and 31 seeded permissions across 6 system roles.
2. **Multi-Tenant Isolation**: Client, contact, authorization, engagement, scope, assignment, and connected system isolation (`assert_client_access`, `assert_engagement_access`, `assert_system_access`).
3. **Universal Event Engine**: Idempotent batch ingestion, secret redaction, SHA-256 hash-chain integrity (`sequence_no`, `previous_integrity_hash`, `integrity_hash`), signed checkpoints, and monitoring coverage tracking.
4. **Connectors & Discovery**: Frappe/ERPNext REST discovery + SSRF guard (`validate_outbound_url`), MariaDB/MySQL schema/CDC metadata, and enterprise connector catalog.
5. **Configuration Audit, Audit Management, Governance & AI**: Property-level snapshot comparison, evidence/findings/investigations/alerts/versioned reports, legal holds, retention policies, backup verification, and grounded AI queries/anomaly detection.
6. **Frontend Dashboard & Workbench**: Client-wise clickable dashboard with category & form-field graphs, sticky Cypraon-themed layout, and system audit workbench.

---

## 4. Missing Components & Architectural Gaps

1. **Documentation Suite**: Target architecture, module dependency map, database ER diagram, security architecture, connector contract, event engine spec, and testing strategy documents under `docs/`.
2. **Worker Queue & Task Organization**: `backend/app/workers/` lacks dedicated queue constants, Beat schedule definitions, and modular task handlers.
3. **WebSocket Manager**: `backend/app/websocket/` lacks a connection manager for real-time event/alert broadcasting.
4. **Shared Constants & Frontend Types**: Magic strings (queues, roles) and shared TypeScript domain types (`ClientItem`, `SystemItem`, `AuditEventItem`) are repeated across files.
5. **Legacy Prototype (`veridox/`)**: Standalone `veridox/` HTML/Python prototype coexists at repo root; preserved without modification for backward compatibility.

---

## 5. Migration & Compatibility Risks

- **Zero Breaking Changes**: Existing router paths (`/api/v1/*`), database tables, Alembic revisions (`0001`–`0010`), and Next.js routes must remain untouched.
- **Uncommitted User Changes**: `frontend/src/app/events/page.tsx`, `frontend/src/app/systems/[id]/page.tsx`, and Cypraon theme files are preserved intact.
- **No Empty Placeholders**: Only create directories and files that contain real, verified code or documentation.

---

## 6. Implementation Plan

1. **Documentation (`docs/`)**: Create the full architecture, database/ER diagram, security, deployment, connector, event engine, and testing documents.
2. **Backend Foundations**: Add `backend/app/core/constants.py`, `backend/app/workers/queues.py`, `backend/app/workers/schedules.py`, `backend/app/workers/tasks/maintenance.py`, and `backend/app/websocket/manager.py`, wiring them cleanly into `celery_app.py`.
3. **Frontend Foundations**: Add `frontend/src/types/audit.ts` and `frontend/src/constants/categories.ts`.
4. **Verification**: Run Python import/syntax checks, `pytest -q`, and `next build` in WSL2, then update `IMPLEMENTATION_STATUS.md` and `CHANGELOG.md`.
