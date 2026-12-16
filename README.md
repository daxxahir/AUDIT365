# AUDIT360

> **Implementation status:** Phase 1 host inspection is complete. The Docker engine did not become healthy, so the PostgreSQL/Redis/FastAPI/Next.js deployment foundation has not been started. See [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

AUDIT360 is an audit collection and inventory platform. The current runnable foundation provides a local HTTP API, append-only SQLite event ledger with hash chaining, field-level change records, inventory snapshots and diffs, connector health/coverage reporting, and a small browser dashboard.

## Run locally

Requires Python 3.11+ and no third-party packages.

```powershell
python -m audit360
```

Open `http://127.0.0.1:8000`. The API schema is at `/api/v1/openapi.json`.

Set `AUDIT360_DB` to choose the SQLite file and `AUDIT360_TOKEN` to require bearer-token authentication. With no token configured, the service is intended for local development only. Bind to localhost by default.

## API quick start

Register a connector with `POST /api/v1/systems`, then send event batches to `POST /api/v1/ingest/events`. Submit inventory to `POST /api/v1/ingest/systems/{system_id}/snapshots` and health/coverage heartbeats to `POST /api/v1/ingest/systems/{system_id}/health`. Search events at `GET /api/v1/events`; verify the ledger using `GET /api/v1/integrity/verify`.

See [docs/architecture.md](docs/architecture.md) for the target system design, coverage model, and phased implementation plan.

The Frappe connector app and bench installation instructions are in [connectors/frappe/audit360_frappe](connectors/frappe/audit360_frappe/README.md).

## Coverage limits

This foundation records only events supplied by a connected source. It does not itself instrument ERP, browser, database, or operating-system activity. Inventory completeness and execution coverage depend on each connector. SQLite is for local development and early evaluation; production deployment needs PostgreSQL, managed identity/secrets, TLS, backup/checkpoint operations, and connector-specific instrumentation before it can be treated as a production audit service.
