# VERIDOX — Universal Connector Architecture

## 1. Contract (`backend/app/connectors/base.py`)
Every connector implements `BaseConnector`:
- `connect()`, `authenticate()`, `test_connection()`
- `discover()`, `collect_events(checkpoint)`, `collect_metadata()`, `collect_snapshot()`
- `get_capabilities()`, `get_health()`, `disconnect()`

## 2. Registered Connectors (`backend/app/connectors/registry.py`)

| Connector Type | Implementation | Primary Capabilities |
|---|---|---|
| `frappe` / `erpnext` | `frappe.py` | REST discovery (Apps, DocTypes, Custom Fields, Property Setters), SSRF guard |
| `mariadb` / `mysql` | `mariadb.py` | Schema metadata, native audit / binlog CDC / query log capability reporting |
| `postgresql`, `rest_api`, `zoho`, `sap` | `enterprise.py` | Read-only cataloged enterprise adapters |

## 3. Design Principles
- **Read-Only Default:** Connectors never modify target schemas or install triggers automatically.
- **Explicit Limitations:** Unsupported capabilities (e.g., direct SQL via Frappe REST) are surfaced in `get_capabilities()` and `limitations`.
- **Decoupled from Event Engine:** Connectors emit normalized payloads; `event_engine` handles persistence, deduplication, redaction, and hash chaining.
