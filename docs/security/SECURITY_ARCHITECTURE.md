# VERIDOX — Security Architecture

## 1. Authentication & Session Controls
- **Password Hashing:** Argon2id via `argon2-cffi` (`backend/app/core/security.py`).
- **Password Policy:** Minimum 12 characters requiring uppercase, lowercase, digit, and special character (`validate_password_strength`).
- **Tokens:** Short-lived HS256 JWT access tokens (`15m` default) + rotating refresh tokens (`7d` default) stored as SHA-256 digests in `refresh_sessions` with token-family reuse detection.
- **Brute-Force Protection:** Per-account lockout (`5` failed attempts → `15m` lock) and Redis-backed IP login rate limiting (`20/min`).

## 2. Authorization & Tenant Isolation
- **RBAC:** 31 granular permissions across 6 roles (`Super Admin`, `Audit Manager`, `Senior Auditor`, `Auditor`, `Reviewer`, `Viewer`), enforced server-side via `require_permission(...)`.
- **Object-Level Isolation:** `assert_client_access`, `assert_engagement_access`, and `assert_system_access` in `backend/app/permissions/isolation.py` restrict non-global roles to assigned engagements.

## 3. Data & Event Integrity
- **Immutable Audit Chain:** Every `AuditEvent` stores `sequence_no`, `previous_integrity_hash`, and `integrity_hash` (SHA-256), verifiable via `/api/v1/integrity/verify/{system_id}` and signed checkpoints.
- **Secret Protection:** Connector credentials are encrypted at rest using Fernet (`backend/app/api/v1/systems.py`); sensitive fields are redacted before event persistence.
- **SSRF Guard:** `validate_outbound_url` in `backend/app/connectors/frappe.py` blocks non-HTTPS external URLs and private/loopback/link-local/reserved IP targets unless explicitly permitted.

## 4. Access & Security Auditing
- `record_access_log` persists authentication events, permission denials, user/role mutations, and client/system lifecycle operations to `audit_access_logs`.
