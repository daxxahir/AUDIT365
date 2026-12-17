# Database Migration Guide

**Migrations Added:**
1. `0011_pg_routines_indexes` ([0011_postgres_routines_and_indexes.py](file:///f:/projects/company_auditlog/backend/migrations/versions/0011_postgres_routines_and_indexes.py)) — 6 functions, 2 stored procedures, 10 indexes.
2. `0012_schema_check_constraints` ([0012_schema_check_constraints.py](file:///f:/projects/company_auditlog/backend/migrations/versions/0012_schema_check_constraints.py)) — 5 domain `CHECK` constraints.

## Deployment Steps
1. Take a `pg_dump -Fc` backup of the target database using PostgreSQL 16 client tools.
2. Verify current revision: `.\.venv\Scripts\python.exe -m alembic current` (expected: `0010_stage12_ai_intelligence`).
3. Apply migrations **before** deploying updated backend code:
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe -m alembic upgrade head
   ```
4. Run `ANALYZE public.audit_events;` on large existing tables.
5. Verify head is `0012_schema_check_constraints` and run the 26-test regression suite.
