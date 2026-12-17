# Database Migration Guide

**Migration File:** `backend/migrations/versions/0011_postgres_routines_and_indexes.py`  
**Revision ID:** `0011_pg_routines_indexes`  
**Down Revision:** `0010_stage12_ai_intelligence`

---

## Pre-Deployment Checklist

1. Verify target PostgreSQL version is 15+ (tested on **PostgreSQL 16.16**).
2. Confirm current Alembic revision is `0010_stage12_ai_intelligence`:
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe -m alembic current
   ```
3. Take a logical backup (`pg_dump`) of the target database before applying the migration in production.
4. **Deployment Ordering:**
   - Apply the database migration **before** rolling out the updated backend application code so all 8 routines exist when the new code starts calling them.
   - Because `0011_pg_routines_indexes` is purely additive (new functions, procedures, and indexes; no table/column drops or renames), existing application instances running `0010` remain 100% compatible during rolling deployment.

## Applying the Migration

```powershell
cd backend
.\.venv\Scripts\python.exe -m alembic upgrade head
```

## Post-Deployment Verification

1. Confirm Alembic head is `0011_pg_routines_indexes`:
   ```powershell
   .\.venv\Scripts\python.exe -m alembic current
   ```
2. Run the automated test suite against the test database (`veridox_test`):
   - `tests/test_stage13_pg_routines.py` (3/3 tests)
   - Full regression suite (26/26 tests)
3. Run `ANALYZE public.audit_events;` if migrating a large existing table so the planner immediately uses `ix_audit_events_system_seq_desc` and `ix_audit_events_system_source_occurred`.
