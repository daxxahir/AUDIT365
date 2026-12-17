# Database Architecture Discovery

**System:** VERIDOX (`company_auditlog`)  
**Audit Date:** 2026-12-17

## 1. Application Stack
- **Backend:** Python 3.12, FastAPI `>=0.115.0`, Pydantic v2, Uvicorn, SQLAlchemy `>=2.0.30`, Alembic `>=1.13.0`, `psycopg[binary]` v3.
- **Frontend:** Next.js `15.5.0`, React `19.0.0`, TypeScript `5.7.2`, Tailwind CSS `3.4.16` (`frontend/`).
- **Workers & Cache:** Celery `>=5.4.0` (queues: `event_processing`, `integrity_verification`), Redis `>=6.1.0` (broker, result backend, login IP rate limiting).
- **Storage & Auth:** Local/S3-compatible object storage (MinIO in `docker-compose.yml`), Argon2id (`argon2-cffi`), JWT (`PyJWT`), Fernet (`cryptography`) for connector secrets.
- **Deployment:** Docker Compose (`postgres:16-alpine`, `redis:7-alpine`, `minio`, `backend`, `celery_worker`, `celery_beat`, `frontend`, Nginx reverse proxy) + Windows/WSL2 `Ubuntu-24.04` dev environment.

## 2. Database Engine & Schema Inventory
- **Engine:** PostgreSQL 16.16 (`Ubuntu 16.16-0ubuntu0.24.04.1`, 64-bit).
- **Extensions:** `plpgsql` (`1.0`), `pgcrypto` (`1.3`).
- **Schema:** `public` — 45 tables (44 application tables + `alembic_version`), 0 views, 0 materialized views, 0 triggers, 0 partitions.
- **Routines (after optimization):** 6 custom SQL/PLpgSQL functions (`fn_*`) and 2 stored procedures (`sp_*`) added in migration `0011_pg_routines_indexes`.
- **Connection Pooling:** SQLAlchemy `QueuePool` (`pool_size=10`, `max_overflow=20`, `pool_recycle=1800`, `pool_pre_ping=True`).

## 3. Observed Architectural Bottlenecks (Pre-Optimization)
- N+1 `selectinload` (4 queries) for RBAC on every authenticated request (`dependencies.py`) + duplicate call in `isolation.py`.
- N+1 `SELECT` loop for `event_fingerprint` deduplication inside `ingest_events` (`event_engine.py`).
- Unindexed `ORDER BY sequence_no DESC LIMIT 1` tail lookup on `audit_events` without concurrency locking.
- Python-side `SELECT` + loop `UPDATE` for session revocation (`auth.py`, `users.py`).
- Absence of domain `CHECK` constraints across all 44 tables.
- Unbounded growth of `discovered_objects` (`304,362` rows / `171.7 MB` in `veridox`).
