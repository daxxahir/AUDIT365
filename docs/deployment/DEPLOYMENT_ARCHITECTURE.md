# VERIDOX — Deployment Architecture

## 1. Containerized Topology (`docker-compose.yml`)
- **`nginx` (`80`/`443`)**: Terminates TLS 1.2/1.3 and reverse-proxies `/api/`, `/health`, and `/`.
- **`frontend` (`3000`)**: Next.js 15 production server (`deployment/docker/frontend.Dockerfile`).
- **`backend` (`8000`)**: FastAPI + Uvicorn (`deployment/docker/backend.Dockerfile`).
- **`celery_worker`**: Celery worker consuming `event_processing` and operational queues.
- **`postgres` (`5432`)**, **`redis` (`6379`)**, **`minio` (`9000`/`9001`)**: Isolated on the internal `veridox_internal` Docker network with no host port exposure.

## 2. Windows Hybrid / WSL2 Development & Production Strategy
- **Local Development (`Run VERIDOX.bat`)**: Runs PostgreSQL 16 and Redis 7 inside WSL2 (`Ubuntu-24.04`), FastAPI/Celery in `backend/.venv`, and Next.js in `~/.veridox-frontend`.
- **Production Strategy (`docs/deployment/windows-production.md`)**: Recommended Hyper-V Ubuntu 24.04 LTS VM on Windows Server with static bridged IP and Docker Engine, or hardened WSL2 with startup Scheduled Task + Windows Firewall restrictions.
