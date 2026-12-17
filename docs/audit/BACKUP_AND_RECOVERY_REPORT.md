# Backup and Recovery Report

## 1. Current Configuration (`veridox` PostgreSQL 16.16)
- `wal_level = replica`
- `archive_mode = off` (continuous WAL archiving / PITR is **not** currently enabled).
- Application-level checkpoint backups (`POST /api/v1/backup/checkpoints`) export `SignedIntegrityCheckpoint` JSON files with SHA-256 verification.

## 2. Restoration Test Evidence (`veridox_test`)
- **Tooling:** `pg_dump -Fc` and `pg_restore --clean --if-exists --no-owner` in WSL2.
- **Observed Compatibility Finding:** The WSL2 client `pg_dump` (v17) emitted `SET transaction_timeout = 0;`, which PostgreSQL 16.16 rejected (1 ignored error). All **45 tables**, **126 indexes**, and **8 custom routines (`fn_*` / `sp_*`)** restored cleanly.
- **Action Required:** Pin `pg_dump` / `pg_restore` to PostgreSQL 16 in production backup containers to match the `postgres:16-alpine` server.

## 3. Recovery Objectives (Recommended Production Targets)
- **RPO:** `<= 15 minutes` (requires enabling `archive_mode = on` + `archive_command` to S3/MinIO or pgBackRest).
- **RTO:** `<= 30 minutes` (automated `pg_restore` / basebackup + WAL replay).
- **Status:** Logical dump/restore is verified; PITR is **not yet production-ready** until `archive_mode = on` is configured in production infrastructure.
