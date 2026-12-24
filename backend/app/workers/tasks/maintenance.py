from __future__ import annotations

import uuid

from sqlalchemy import text

from app.database.session import SessionLocal
from app.engines.event_engine import verify_system_integrity
from app.workers.celery_app import celery_app


@celery_app.task(
    name="veridox.integrity.verify_system",
    queue="integrity_verification",
    autoretry_for=(Exception,),
    retry_backoff=True,
    max_retries=3,
)
def verify_system_integrity_task(system_id: str) -> dict:
    """Verify the SHA-256 audit event hash chain for a connected system."""
    with SessionLocal() as db:
        return verify_system_integrity(db, uuid.UUID(system_id))


@celery_app.task(
    name="veridox.maintenance.cleanup_expired_sessions",
    queue="event_processing",
    autoretry_for=(Exception,),
    retry_backoff=True,
    max_retries=3,
)
def cleanup_expired_sessions_task(retention_days: int = 30) -> dict[str, int]:
    """Delete expired or revoked refresh_sessions older than retention_days."""
    with SessionLocal() as db:
        res = db.execute(
            text(
                "DELETE FROM public.refresh_sessions "
                "WHERE (revoked_at IS NOT NULL AND revoked_at < timezone('utc', now()) - make_interval(days => :days)) "
                "   OR (expires_at < timezone('utc', now()) - make_interval(days => :days))"
            ),
            {"days": max(1, retention_days)},
        )
        db.commit()
        return {"deleted_sessions": int(res.rowcount or 0)}


@celery_app.task(
    name="veridox.maintenance.prune_old_discovery_objects",
    queue="event_processing",
    autoretry_for=(Exception,),
    retry_backoff=True,
    max_retries=3,
)
def prune_old_discovery_objects_task(keep_latest_jobs: int = 3) -> dict[str, int]:
    """Prune discovered_objects from superseded discovery_jobs, keeping the latest N jobs per system."""
    with SessionLocal() as db:
        res = db.execute(
            text(
                "DELETE FROM public.discovered_objects d "
                "USING ("
                "    SELECT id FROM ("
                "        SELECT id, ROW_NUMBER() OVER (PARTITION BY system_id ORDER BY started_at DESC) AS rn "
                "        FROM public.discovery_jobs"
                "    ) ranked "
                "    WHERE ranked.rn > :keep"
                ") old_jobs "
                "WHERE d.job_id = old_jobs.id"
            ),
            {"keep": max(1, keep_latest_jobs)},
        )
        db.commit()
        return {"deleted_objects": int(res.rowcount or 0)}


@celery_app.task(
    name="veridox.reports.run_due_schedules",
    queue="event_processing",
    autoretry_for=(Exception,),
    retry_backoff=True,
    max_retries=3,
)
def run_due_report_schedules_task() -> dict[str, int]:
    """Execute all active, due client report schedules idempotently."""
    from datetime import datetime, timezone
    from sqlalchemy import select
    from app.models.organization import Client
    from app.models.reporting import ReportSchedule, ReportTemplate
    from app.services.reporting_engine import (
        advance_schedule_next_run,
        compute_reporting_period,
        execute_report_run,
    )

    now = datetime.now(timezone.utc)
    executed = 0
    with SessionLocal() as db:
        due = db.scalars(
            select(ReportSchedule).where(
                ReportSchedule.is_active.is_(True),
                ReportSchedule.next_run_at <= now,
            )
        ).all()
        for sched in due:
            client = db.get(Client, sched.client_id)
            tpl = db.get(ReportTemplate, sched.template_id)
            if not client or not tpl:
                continue
            p_start, p_end, p_label = compute_reporting_period(sched.frequency, now)
            idem_key = f"sched-{sched.id}-{p_start.date().isoformat()}-{p_end.date().isoformat()}"
            sys_ids = [uuid.UUID(s) for s in (sched.included_system_ids or [])]
            execute_report_run(
                db,
                client=client,
                template=tpl,
                report_type=sched.frequency,
                period_start=p_start,
                period_end=p_end,
                idempotency_key=idem_key,
                title=f"{client.company_name} — {sched.frequency.title()} Report ({p_label})",
                schedule_id=sched.id,
                system_ids=sys_ids or None,
            )
            sched.last_run_at = now
            sched.next_run_at = advance_schedule_next_run(sched, now)
            db.commit()
            executed += 1
    return {"executed_schedules": executed}


@celery_app.task(
    name="veridox.sync.all_systems",
    queue="event_processing",
    autoretry_for=(Exception,),
    retry_backoff=True,
    max_retries=3,
)
def sync_all_systems_task() -> dict:
    """Automatically synchronize all active connected systems across all clients every 3 hours."""
    from app.services.sync_engine import sync_all_active_systems

    with SessionLocal() as db:
        return sync_all_active_systems(db)
