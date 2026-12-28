from __future__ import annotations

from celery import Celery

from app.config.settings import get_settings
from app.workers.queues import DEFAULT_QUEUE
from app.workers.schedules import CELERY_BEAT_SCHEDULE

settings = get_settings()

celery_app = Celery(
    "veridox",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_backend,
    include=["app.workers.tasks.maintenance"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    task_default_queue=DEFAULT_QUEUE,
    task_routes={
        "veridox.integrity.*": {"queue": "event_processing"},
        "veridox.maintenance.*": {"queue": "event_processing"},
        "veridox.reports.*": {"queue": "event_processing"},
        "veridox.sync.*": {"queue": "event_processing"},
    },
    beat_schedule=CELERY_BEAT_SCHEDULE,
)


@celery_app.task(name="veridox.health.ping")
def health_ping() -> dict[str, str]:
    return {"status": "ok"}
