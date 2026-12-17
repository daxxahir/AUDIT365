# VERIDOX — Project Structure

This document reflects the actual, verified project layout adapted from the 12-stage roadmap without empty placeholder folders.

```text
company_auditlog/
├── backend/
│   ├── app/
│   │   ├── api/v1/              # 14 FastAPI v1 routers (auth, clients, engagements, systems, events, ...)
│   │   ├── config/              # Pydantic BaseSettings (settings.py)
│   │   ├── connectors/          # BaseConnector, registry, frappe, mariadb, enterprise
│   │   ├── core/                # security.py, logging.py, exceptions.py, constants.py
│   │   ├── database/            # SQLAlchemy engine, Base, SessionLocal (session.py)
│   │   ├── engines/             # event_engine.py, configuration_engine.py
│   │   ├── middleware/          # request_id.py
│   │   ├── models/              # 9 domain ORM modules (identity, organization, events, ...)
│   │   ├── permissions/         # RBAC dependencies.py & tenant isolation.py
│   │   ├── schemas/             # Pydantic request/response schemas
│   │   ├── websocket/           # ConnectionManager (manager.py)
│   │   ├── workers/             # celery_app.py, queues.py, schedules.py, tasks/
│   │   └── main.py              # FastAPI application factory
│   ├── migrations/              # Alembic env.py & versions/0001..0010
│   ├── requirements/            # base.txt, dev.txt
│   └── tests/                   # Stage 1–11 pytest integration suites
├── frontend/
│   ├── src/
│   │   ├── app/                 # Next.js 15 App Router pages (12 routes)
│   │   ├── components/          # AuditCharts.tsx, PaginationBar.tsx, SortableTable.tsx
│   │   ├── constants/           # categories.ts
│   │   ├── layouts/             # AppShell.tsx (sticky sidebar + navbar + user popover)
│   │   ├── services/            # api.ts (centralized fetch + token refresh)
│   │   ├── styles/              # globals.css (Cypraon CSS tokens)
│   │   ├── types/               # audit.ts (shared domain interfaces)
│   │   └── utils/               # suspicious.ts (client-side alert helpers)
│   ├── next.config.mjs
│   ├── package.json
│   └── tailwind.config.ts
├── connectors/frappe/           # Native Frappe/ERPNext app
├── deployment/                  # Dockerfiles, nginx.conf, windows/README.md
├── docs/                        # Architecture, DB, Security, Deployment, Connectors, Monitoring, Testing
├── scripts/windows/             # Host inspection & operational scripts
├── sdk/                         # Python & TypeScript SDKs
├── .env.example
├── docker-compose.yml
├── README.md
├── IMPLEMENTATION_STATUS.md
└── CHANGELOG.md
```
