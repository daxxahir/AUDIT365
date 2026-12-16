# Windows Server Production Deployment Guide

## Supported Deployment Architecture

1. **Recommended on Windows Server**: Host a dedicated Linux VM (Ubuntu 24.04 LTS on Hyper-V) running Docker Engine + Docker Compose v2 with `docker-compose.yml`. Do **not** rely on Docker Desktop for production Windows Server workloads.
2. **IP-Based HTTPS**: Generate an internal CA or IP-SAN certificate for the server's static IPv4 address (no DNS domain required) and place `server.crt` and `server.key` under `deployment/nginx/certs/`.
3. **Firewall**: Allow inbound TCP `443` (and `80` for HTTPS redirect) from approved internal networks only. Keep PostgreSQL (`5432`), Redis (`6379`), and MinIO (`9000`) isolated on the internal Docker network.
4. **Development Host Note**: On this local Windows 11 Home evaluation machine (7.7 GB RAM), Docker Desktop's daemon pipe is unavailable. Development/verification uses WSL2 Ubuntu 24.04 for PostgreSQL 16 and Redis 7, and local Python 3.12 / Node.
