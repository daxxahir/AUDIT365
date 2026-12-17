# Application Performance Audit

**Measured via FastAPI `TestClient` against `veridox_test`:**

| Endpoint | Avg | P50 | P95 | P99 | RPS |
|---|---|---|---|---|---|
| `GET /health` | `54.76 ms` | `49.10 ms` | `88.57 ms` | `89.57 ms` | `18.3` |
| `GET /api/v1/auth/me` | `46.53 ms` | `38.47 ms` | `115.10 ms` | `154.13 ms` | `21.5` |
| `GET /api/v1/clients` | `26.47 ms` | `22.25 ms` | `71.55 ms` | `83.66 ms` | `37.8` |
| `POST /api/v1/events/ingest` (50 events) | `113.83 ms` | `99.54 ms` | `205.21 ms` | `205.21 ms` | `8.8` |
| `GET /api/v1/events?limit=50` | `39.25 ms` | `34.32 ms` | `58.32 ms` | `107.14 ms` | `25.5` |
| `GET /api/v1/security/coverage-summary/{id}` | `34.43 ms` | `24.81 ms` | `83.81 ms` | `234.16 ms` | `29.0` |

## Stack Observations
- **Backend:** `_check_redis` in `health.py` and `_check_login_rate_limit` in `auth.py` open a new `redis.Redis.from_url(...)` connection per call instead of sharing a module-level `redis.ConnectionPool`.
- **Frontend (`frontend/`):** Next.js 15.5 + React 19; `api.ts` uses `sessionStorage` for JWTs and deduplicates concurrent refresh calls via `refreshPromise`.
- **Workers:** Celery Beat (`schedules.py`) currently only runs `veridox.health.ping` every 15 minutes; no scheduled retention/session cleanup task is registered yet.
