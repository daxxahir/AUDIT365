# VERIDOX — Module Dependencies

## Dependency Direction Rules

To prevent circular imports and maintain clean separation of concerns:

```text
api/v1/*  ──▶  permissions/*  ──▶  models/*  ──▶  database/session.py
   │                │
   ├──▶  schemas/*  │
   ├──▶  engines/*  └──▶  core/security.py, core/logging.py, core/constants.py
   └──▶  connectors/* (via connector_registry)
```

1. **Models (`backend/app/models/*`)** depend only on `app.database.session.Base` and standard SQLAlchemy types. They never import `api`, `services`, `engines`, or `connectors`.
2. **Connectors (`backend/app/connectors/*`)** depend only on `BaseConnector`, `connector_registry`, and standard/HTTP libraries. They never import `api` routes or ORM models directly.
3. **Engines (`backend/app/engines/*`)** depend on `models/*` and `schemas/*`, and are independent of individual connectors.
4. **Permissions (`backend/app/permissions/*`)** depend on `models/*` and `core/*`, and are injected into `api/v1/*` via FastAPI `Depends(...)`.
5. **Workers (`backend/app/workers/*`)** depend on `config`, `database`, `engines`, and `connectors` — never on `api/v1/*`.
6. **Frontend (`frontend/src/*`)** communicates exclusively via `services/api.ts` over `/api/v1/*` HTTP endpoints.
