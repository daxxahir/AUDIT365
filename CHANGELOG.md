# Changelog

## 0.4.0 — Architecture Documentation, Modular Foundations & UI Refinements (2026-12-16)
- Added `docs/architecture/*`, `docs/database/*`, `docs/security/*`, `docs/deployment/DEPLOYMENT_ARCHITECTURE.md`, `docs/connectors/CONNECTOR_ARCHITECTURE.md`, `docs/monitoring/EVENT_ENGINE.md`, and `docs/testing/TESTING_STRATEGY.md`.
- Added `backend/app/core/constants.py`, `backend/app/workers/queues.py`, `backend/app/workers/schedules.py`, `backend/app/workers/tasks/maintenance.py`, and `backend/app/websocket/manager.py`.
- Added `frontend/src/types/audit.ts` and `frontend/src/constants/categories.ts`, client-wise clickable audit log dashboard, sticky `AppShell` with bottom-left account menu, and Cypraon color palette with light-mode contrast fixes.

## 0.3.0 — Stages 1–12 Complete & Verified (2026-12-14)
- Implemented Stages 2–12 backend modules, Alembic migrations (`0002`–`0010`), Python/TypeScript SDKs (`sdk/`), and Next.js frontend pages.
- Verified all 10 Alembic migrations on PostgreSQL 16, 22/22 `pytest` tests, Celery + Redis 7 task execution, and Next.js 15.5.29 production build (`13/13` static routes).

## 0.2.0 — Stage 1 Foundation (2026-12-14)
- Scaffolded `backend/`, `frontend/`, `deployment/`, `.env.example`, and `docker-compose.yml`.

## 0.1.0 — Prototype Foundation (2026-12-10)
- Initial dependency-free Python/SQLite prototype (`veridox/`) and Frappe app scaffold (`connectors/frappe/veridox_frappe/`).
