# Rollback Guide

**Target Revision:** `0011_pg_routines_indexes` $\rightarrow$ `0010_stage12_ai_intelligence`

---

## Safe Rollback Procedure

1. **Application Rollback First (if rolling back both code and schema):**
   - Deploy the previous backend application version that uses inline SQL/ORM queries instead of `fn_*` / `sp_*` routines.
2. **Database Schema Rollback:**
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe -m alembic downgrade 0010_stage12_ai_intelligence
   ```
3. **What `downgrade()` Removes:**
   - Drops stored procedures: `sp_revoke_session_family`, `sp_revoke_user_sessions`.
   - Drops functions: `fn_upsert_monitoring_coverage`, `fn_get_system_coverage_summary`, `fn_find_existing_event_fingerprints`, `fn_get_system_chain_head`, `fn_check_user_client_access`, `fn_get_user_roles_permissions`.
   - Drops all 10 indexes added in `0011_pg_routines_indexes`.
4. **Data Impact:**
   - **Zero data loss.** No tables, columns, rows, or constraints were modified or deleted by `0011_pg_routines_indexes`.
5. **Verification:**
   - Verified `upgrade head` $\rightarrow$ `downgrade -1` $\rightarrow$ `upgrade head` cycle cleanly on `veridox_test`.
