# Database Security Audit

## 1. Access Control & Privileges
- **Database Role:** Application connects as `veridox` (`rolsuper=False`, `rolcanlogin=True`, `rolbypassrls=False`), adhering to least privilege.
- **Routine Security:** All 8 functions/procedures use `SECURITY INVOKER` (no privilege escalation).
- **TLS / Encryption in Transit:** PostgreSQL `ssl = on`.

## 2. SQL Injection & Query Safety
- All ORM queries and `text(...)` calls use parameterized bind variables (`:param`). Zero string-interpolated SQL or unsafe dynamic SQL (`EXECUTE`) in any routine.

## 3. Secrets & Credential Management
- **Passwords:** Hashed with Argon2id (`argon2-cffi`); refresh tokens stored as SHA-256 hashes.
- **Finding (MEDIUM):** `ConnectorCredential.encrypted_secret` is encrypted with Fernet using a key derived from `settings.jwt_secret_key` (`systems.py`, `discovery.py`). If `jwt_secret_key` is rotated, existing connector credentials become undecryptable unless re-encrypted. Recommend separating `CONNECTOR_ENCRYPTION_KEY` from `JWT_SECRET_KEY`.
- **Finding (LOW):** `log_min_duration_statement = -1` in PostgreSQL; recommend enabling slow-query logging (e.g., `500 ms`) in production without logging bind parameters containing PII/secrets.
