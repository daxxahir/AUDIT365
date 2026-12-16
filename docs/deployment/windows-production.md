# AUDIT360 Windows Server Production Deployment

## Target Environment
- **Target OS:** Windows Server (with Hyper-V Linux VM running Ubuntu 24.04 LTS + Docker Engine & Compose v2, or validated Linux container host).
- **Access Model:** Static IPv4 address over HTTPS (IP-SAN TLS certificate or internal CA); no DNS domain assumed.

## Required Services
- `postgres` (PostgreSQL 16) — Central AUDIT360 relational database.
- `redis` (Redis 7) — Celery broker, result backend, and short-lived coordination.
- `minio` — Private encrypted S3-compatible object storage for evidence artifacts.
- `backend` — FastAPI modular monolith (`uvicorn app.main:app`).
- `celery_worker` — Independent background worker processes.
- `celery_beat` — Celery periodic scheduler.
- `frontend` — Next.js enterprise UI.
- `nginx` — TLS-terminating reverse proxy (ports 80 -> 443 redirect, 443 HTTPS).

## TLS Certificate Generation (IP-Based HTTPS)
Generate an internal CA-signed or self-signed IP-SAN certificate for the deployment IP (example `10.64.114.107`):
```bash
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout deployment/nginx/certs/server.key \
  -out deployment/nginx/certs/server.crt \
  -subj "/CN=10.64.114.107" \
  -addext "subjectAltName=IP:10.64.114.107,IP:127.0.0.1"
```

## Startup
```bash
cp .env.example .env
# Edit .env with strong generated secrets before starting
docker compose up -d --build
docker compose exec backend alembic upgrade head
```
