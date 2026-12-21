# CLIENT_WORKSPACE_ARCHITECTURE_REPORT

## 1. Existing Architecture Findings
- **Frontend:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, Lucide icons, centralized `AuthContext`, `StandardTabs`, and `.vx-*` design tokens.
- **Backend:** FastAPI + SQLAlchemy + PostgreSQL + Redis + Celery with existing RBAC and multi-tenant isolation helpers (`is_global_org_role`, `get_assigned_engagement_ids`, `assert_client_access`, `assert_system_access`).
- **Existing Gaps Identified:**
  1. No centralized active-client workspace context or persistent sidebar workspace selector.
  2. No `PATCH /api/v1/clients/{client_id}` endpoint for editing client details from the workspace selector.
  3. `GET /api/v1/events?client_id=...` did not call `assert_client_access(db, user, client_id)` when a non-global user passed `client_id`.
  4. `GET /api/v1/systems` did not accept an optional `client_id` query filter.

## 2. Final Client Workspace Architecture
- **`ClientContext` (`frontend/src/contexts/ClientContext.tsx`):**
  - Fetches authorized clients from `GET /api/v1/clients` scoped to the authenticated user.
  - Persists active client and recent clients per user (`veridox_active_client:${user.id}`, `veridox_recent_clients:${user.id}`).
  - Re-validates persisted IDs against live backend-authorized client records on every load/login.
  - Increments `workspaceVersion` on workspace switch and discards stale async responses with monotonic request-ID guards.
- **`ClientWorkspaceSelector` (`frontend/src/components/ClientWorkspaceSelector.tsx`):**
  - Mounted persistently in the sidebar above `<nav>` inside `AppShell.tsx`.
  - Features `CLIENT WORKSPACE` header, permission-gated `Edit` and `+ New` actions, search box, **All Clients** aggregate option, **Recent** section, alphabetical client list, active indicator, and inactive status labels.
  - Real `POST /api/v1/clients` Create Modal and `PATCH /api/v1/clients/{id}` Edit Modal wired directly to the backend.

## 3. Client-Specific vs. Global Module Classification
| Scope | Modules |
|---|---|
| **Client-Scoped** | Dashboard (`/`), Connected Systems (`/systems`), Audit Events (`/events`), Alerts (`/alerts`), Findings & Investigations (`/findings`), Reports (`/reports`), Client Details (`/clients/[id]`) |
| **Global / Platform-Level** | Users & Roles (`/admin/users`), Security Access Logs (`/admin/access-logs`), Client Directory (`/clients`) |
| **User-Specific** | Profile & Security (`/profile`), Auth Session (`/login`), Theme Preference |

## 4. Database Schema Changes
- **None required.** All operational tables (`clients`, `audit_engagements`, `connected_systems`, `audit_events`, `findings`, `alerts`, `reports`) already enforce `client_id` foreign keys.

## 5. API & Authorization Changes
- **`backend/app/schemas/organization.py`:** Added `ClientUpdateRequest`.
- **`backend/app/api/v1/clients.py`:** Added `PATCH /api/v1/clients/{client_id}` requiring `clients.update`, enforcing `assert_client_access`, and recording `clients.update` diffs in `audit_access_log`.
- **`backend/app/api/v1/events.py`:** Enforced `assert_client_access(db, user, client_id)` when `client_id` is supplied.
- **`backend/app/api/v1/systems.py`:** Added optional `client_id` query filter with `assert_client_access(db, user, client_id)`.

## 6. Frontend Modules Updated
- `frontend/src/contexts/ClientContext.tsx` (new)
- `frontend/src/components/ClientWorkspaceSelector.tsx` (new)
- `frontend/src/app/layout.tsx` (wrapped app in `ClientProvider`)
- `frontend/src/layouts/AppShell.tsx` (mounted selector + active client breadcrumb badge)
- `frontend/src/app/page.tsx` (Dashboard scoped to active client)
- `frontend/src/app/systems/page.tsx` (Systems/Connectors/Agents scoped to active client)
- `frontend/src/app/events/page.tsx` (Audit Events synced to active client)
- `frontend/src/app/alerts/page.tsx` (Alerts synced to active client)
- `frontend/src/app/findings/page.tsx` (Alerts/Findings/Investigations scoped to active client)
- `frontend/src/app/reports/page.tsx` (Reports filter & create/schedule forms synced to active client)
- `frontend/src/app/clients/page.tsx` (Syncs `ClientContext` after create/delete)

## 7. Security & Isolation Verification
- Backend enforces `assert_client_access` on client reads, client updates, client-filtered events, and client-filtered systems.
- Persisted `localStorage` client ID is never trusted without backend list validation.
- Switching users resets `ClientContext` immediately and isolates storage keys by `user.id`.

## 8. Migration & Rollback
- **No destructive migrations.** Rollback consists of reverting the modified frontend/backend source files and rebuilding the Next.js frontend.

## 9. Testing & Remaining Limitations
- Python syntax check (`py_compile`) passed on all modified backend files.
- Frontend `tsc --noEmit` and production `next build` executed via WSL2 build pipeline (see final verification message).
- Full live backend reload (restarting `uvicorn` for the new `PATCH /clients/{id}` endpoint) should be performed if the currently running Windows `uvicorn` process was not launched with `--reload`.
