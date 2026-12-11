# AUDIT360 — Internal Continuous Software Auditing Platform

AUDIT360 is an internal continuous software auditing platform for multi-client, multi-engagement auditing of ERP systems (starting with Frappe / ERPNext), databases (starting with MariaDB / MySQL), APIs, configurations, and infrastructure.

## Architecture Overview

- **Backend**: Python 3.12 + FastAPI + SQLAlchemy + Alembic + Celery
- **Frontend**: Next.js 15 + React 19 + TypeScript + Tailwind CSS
- **Database**: PostgreSQL 16 (internal Docker network only)
- **Queue / Cache**: Redis 7.4 (internal Docker network only)
- **Evidence Storage**: Garage S3-compatible object store (`dxflrs/garage:v1.0.1`, internal Docker network only)
- **Reverse Proxy**: Nginx 1.27

## Windows Deployment & Production Assessment

### Inspected Host Environment
- **OS**: Microsoft Windows 10 Pro (10.0.19045, Build 19045, 64-bit)
- **CPU**: Intel Xeon W-2135 (6 cores / 12 threads)
- **RAM**: 31.57 GB
- **WSL2**: `Ubuntu-24.04` (Ubuntu 24.04.5 LTS) with systemd enabled
- **Container Runtime**: Docker Engine 29.1.3 & Docker Compose 2.40.3 inside WSL2
- **Host IP**: `192.168.0.189/24` (WSL2 NAT bridge `172.29.48.1/20`)
- **Firewall**: Windows Defender Firewall ON across Domain, Private, and Public profiles

### WSL2 Production Limitations & Supported Alternatives
Running Docker Engine inside WSL2 on Windows 10 Pro has important operational limitations compared to a dedicated Linux server:
1. **NAT Networking**: Windows 10 Pro WSL2 uses NAT networking (`vEthernet (WSL)`), not mirrored networking (which requires Windows 11 22H2+). External LAN clients accessing `192.168.0.189` require `netsh interface portproxy` rules (see `scripts/windows/04-configure-firewall.ps1 -ConfigureWslPortProxy`), and the WSL2 IP can change across reboots.
2. **Lifecycle & Auto-Start**: WSL2 automatically shuts down when all interactive sessions exit unless kept alive by a background process or a Windows Scheduled Task running at boot.
3. **Workstation OS**: Windows 10 Pro is subject to Windows Update automatic reboots outside maintenance windows.
4. **TLS on IP Address**: Currently serving HTTP on port 80 for initial IP-based setup. Do **not** expose over untrusted networks with real credentials until HTTPS (e.g., internal Enterprise CA certificate or VPN-restricted access) is configured and verified.

**Supported Production Alternatives**:
- **Option A (Recommended for Windows Server 2022/2025)**: Provision a Hyper-V Ubuntu 24.04 LTS VM on Windows Server with static bridged IP and Docker Engine.
- **Option B (WSL2 with Hardening)**: Configure a Windows Scheduled Task at startup to keep WSL2 running, refresh `netsh portproxy`, and restrict access to internal VPN/LAN via Windows Firewall.

## Windows Scripts (`scripts/windows/`)

| Script | Purpose | Requires Admin |
|---|---|---|
| `01-check-environment.ps1` | Inspect OS, CPU, RAM, disk, WSL2, Docker, IPs, ports, firewall | No |
| `02-install-wsl.ps1` | Enable WSL2 and install Ubuntu 24.04 LTS | Yes (if not installed) |
| `03-install-docker.ps1` | Install Docker Engine & Compose inside WSL2 | Sudo in WSL |
| `04-configure-firewall.ps1` | Allow HTTP/HTTPS only; optional WSL2 portproxy | Yes |
| `05-deploy-audit360.ps1` | Build and start Docker Compose stack | No |
| `run.bat` | Windows launcher: build, migrate, wait for health, open the app, and keep WSL2 alive | No |
| `06-backup.ps1` | Dump PostgreSQL + tar evidence + SHA256 + optional OpenSSL encryption | No |
| `07-restore.ps1` | Verify SHA256 and restore DB (requires explicit `RESTORE` confirmation) | No |
| `08-health-check.ps1` | Check container status, `/api/v1/health`, and frontend HTTP 200 | No |

## Quick Start (Phase 1)

```powershell
# 1. Inspect host environment
powershell -ExecutionPolicy Bypass -File .\scripts\windows\01-check-environment.ps1

# 2. Initialize .env with random secrets (inside WSL2)
wsl -d Ubuntu-24.04 -- bash /mnt/d/auditlog/scripts/deployment/init-env.sh

# 3. Build, start, migrate, and open the app (leave its window open)
.\run.bat

# 4. Bootstrap initial Super Admin (one-time)
wsl -d Ubuntu-24.04 -- bash -c "cd /mnt/d/auditlog && docker compose exec backend python -m app.cli create-admin"

# 5. Verify health
powershell -ExecutionPolicy Bypass -File .\scripts\windows\08-health-check.ps1
```

## Security Notes
- `.env` is excluded from Git and generated with random secrets via `scripts/deployment/init-env.sh`.
- PostgreSQL (`5432`), Redis (`6379`), and Garage S3 (`3900`) are isolated on `audit360_internal` and **never** published to the host.
- Existing Frappe containers on port `8080` are untouched.

## Configuration Audit and Database Discovery (Stages 6–7)

Stage 6 stores deterministic, property-level Frappe configuration snapshots and compares snapshot pairs with completeness-aware Added, Removed, Modified, and Unknown outcomes. Confirmed changes are routed through the Stage 4 event pipeline. Stage 7 registers read-only TLS connections to MariaDB/MySQL and records schema, version, and available user/privilege metadata.

Database metadata discovery is available to read-only connections. Authorized operators can also enable row-binlog CDC for supported MariaDB/MySQL versions with the required privileges and ROW/FULL settings. CDC writes normalized events through the Stage 4 pipeline and advances durable checkpoints only after event persistence; unsupported events or purged history are shown as gaps. Actor and source IP are not provided by row events. See [configuration audit](docs/configuration-audit.md), the [MariaDB/MySQL connector](docs/connectors/mariadb-mysql.md), and the [Stage 6–7 implementation notes](docs/stage6-7-implementation.md) for coverage, routes, setup, and recovery limits.
# AUDIT365
