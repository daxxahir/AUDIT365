# AUDIT360 Frappe connector

Frappe app for ERPNext/Frappe sites. The connector observes document hooks (create, update, submit, cancel, delete), emits one change entry per changed field, scans accessible DocType/DocField metadata daily, and sends health/coverage metadata. Delivery is queued after commit so an unavailable central service does not block the document save; failed jobs are logged and retried by Frappe's queue.

## Install on a bench

Copy this app repository to a location reachable by the Frappe bench, then run:

```sh
bench get-app /path/to/audit360_frappe
bench --site your-site install-app audit360_frappe
bench --site your-site migrate
bench restart
```

The connector package requires `requests` (declared in `pyproject.toml`).

## Register and configure

Create a connected system in AUDIT360 using the API. If the AUDIT360 server has `AUDIT360_TOKEN` enabled, use that bearer token for this admin registration request and configure the same token in Frappe connector settings. For a development server without auth, omit the header. Use the actual URL reachable from the Frappe server; `127.0.0.1` refers to the Frappe host itself.

```sh
curl -X POST http://audit360-host:8000/api/v1/systems \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <admin-token>' \
  -d '{"tenant_id":"default","name":"ERPNext production","application":"Frappe / ERPNext","connector_type":"frappe","company":"Your company"}'
```

Copy the returned `id` into **AUDIT360 Connector Settings** along with the API base URL and token. In production, expose AUDIT360 over HTTPS behind an authenticated reverse proxy; do not use the local development server or a shared global token as the final connector security model. Press **Enable Connector**, save, then run `bench --site your-site execute audit360_frappe.inventory.run_scan` to send the first inventory snapshot.

## What is observed

- Server-side document create/update/submit/cancel/delete lifecycle hooks and field changes visible to Frappe's document model.
- Child row add/delete/edit and row order changes.
- Accessible DocType definitions, fields, and permissions in daily inventory snapshots.
- Queue/transport errors in Frappe error logs.

This version does not observe direct SQL outside Frappe, browser page views, every API request, or all Python/JavaScript function executions. It does not yet scan Client Scripts, Server Scripts, Property Setters, Workflows, Reports, Hooks or app source code. Coverage heartbeat marks those categories as not scanned or partial. This connector targets Frappe v14/v15-style hook APIs; install against a staging site first and check the bench logs for version-specific compatibility.
