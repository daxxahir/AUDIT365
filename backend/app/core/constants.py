from __future__ import annotations

SYSTEM_ROLES: tuple[str, ...] = (
    "Super Admin",
    "Audit Manager",
    "Senior Auditor",
    "Auditor",
    "Reviewer",
    "Viewer",
)

GLOBAL_ORG_ROLES: tuple[str, ...] = (
    "Super Admin",
    "Audit Manager",
    "Security Admin",
)

DEFAULT_PAGE_SIZE = 35
MAX_PAGE_SIZE = 500
DEFAULT_RETENTION_DAYS = 365
