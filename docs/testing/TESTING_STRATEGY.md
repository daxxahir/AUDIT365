# VERIDOX — Testing Strategy

## 1. Backend Test Suites (`backend/tests/`)
Tests run against a dedicated PostgreSQL test database (`veridox_test`) configured in `backend/tests/conftest.py`:

| Suite | Coverage |
|---|---|
| `test_stage1_foundation.py` | Health, live/ready checks, OpenAPI availability |
| `test_stage2_auth_rbac.py` | Bootstrap, login, refresh rotation & reuse detection, lockout, RBAC, password policy |
| `test_stage3_org_isolation.py` | Client/engagement lifecycle, cross-client & cross-engagement isolation |
| `test_stage4_event_engine.py` | 8-property events, deduplication, secret redaction, SHA-256 chain integrity, checkpoints |
| `test_stage5_frappe_discovery.py` | Frappe connector registration, SSRF guard, discovery, incremental sync |
| `test_stage6_configuration_audit.py` | Property-level snapshot comparison, partial snapshot handling |
| `test_stage7_database_audit.py` | MariaDB schema snapshot, DML/DDL, binlog gap handling |
| `test_stage8_monitoring_engines.py` | App, API, Auth, Runtime, File, Infrastructure monitoring routes |
| `test_stage9_audit_management.py` | Evidence, findings, investigations, alerts, versioned reports |
| `test_stage10_governance.py` | Legal holds blocking deletion, backup verification |
| `test_stage11_connectors_agents.py` | Enterprise connector catalog, agent enrollment & revocation |

## 2. Frontend Verification
- TypeScript type checking (`tsc --noEmit`) and Next.js production build (`next build`) executed in WSL2 (`~/.veridox-frontend`).
