from __future__ import annotations

from celery.schedules import crontab

CELERY_BEAT_SCHEDULE: dict[str, dict] = {
    "veridox-worker-health-ping": {
        "task": "veridox.health.ping",
        "schedule": crontab(minute="*/15"),
        "options": {"queue": "event_processing"},
    },
    "veridox-cleanup-expired-sessions": {
        "task": "veridox.maintenance.cleanup_expired_sessions",
        "schedule": crontab(hour=3, minute=0),
        "options": {"queue": "event_processing"},
    },
    "veridox-prune-old-discovery-objects": {
        "task": "veridox.maintenance.prune_old_discovery_objects",
        "schedule": crontab(hour=3, minute=30),
        "options": {"queue": "event_processing"},
    },
    "veridox-run-due-report-schedules": {
        "task": "veridox.reports.run_due_schedules",
        "schedule": crontab(minute="*/15"),
        "options": {"queue": "event_processing"},
    },
    "veridox-auto-sync-all-systems": {
        "task": "veridox.sync.all_systems",
        "schedule": crontab(minute=0, hour="*/3"),
        "options": {"queue": "event_processing"},
    },
}
