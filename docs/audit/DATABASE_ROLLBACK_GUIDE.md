# Database Rollback Guide

## Rolling Back to `0010_stage12_ai_intelligence`

1. Roll back the backend application to the previous release first if rolling back `0011`.
2. Execute Alembic downgrade:
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe -m alembic downgrade 0010_stage12_ai_intelligence
   ```
3. **Impact:**
   - `0012` drops the 5 `CHECK` constraints.
   - `0011` drops `sp_revoke_session_family`, `sp_revoke_user_sessions`, `fn_upsert_monitoring_coverage`, `fn_get_system_coverage_summary`, `fn_find_existing_event_fingerprints`, `fn_get_system_chain_head`, `fn_check_user_client_access`, `fn_get_user_roles_permissions`, and the 10 added indexes.
   - **Zero data loss:** No tables, columns, or rows are modified or deleted.
4. **Verification:** Both `0011` and `0012` passed full `upgrade` $\rightarrow$ `downgrade` $\rightarrow$ `upgrade` cycles on `veridox_test`.
