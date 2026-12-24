from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.identity import InternalUser
from app.models.organization import Client
from app.models.reporting import ReportRun, ReportSchedule, ReportTemplate
from app.permissions.dependencies import require_permission
from app.permissions.isolation import assert_client_access, is_global_org_role
from app.services.reporting_engine import (
    REPORT_FIELD_REGISTRY,
    advance_schedule_next_run,
    build_client_report_snapshot,
    compute_reporting_period,
    ensure_default_cypraon_template,
    execute_report_run,
    render_report_html,
    sanitize_html_template,
)

router = APIRouter(prefix="/api/v1", tags=["reporting-engine"])


class TemplateCreateRequest(BaseModel):
    client_id: uuid.UUID | None = None
    name: str = Field(min_length=2, max_length=200)
    description: str | None = None
    report_type: str = Field(default="monthly", pattern="^(monthly|quarterly|yearly|custom|executive_summary)$")
    html_template: str = Field(min_length=10)
    selected_fields: list[str] = Field(default_factory=list)
    selected_sections: list[str] = Field(default_factory=list)
    is_active: bool = True


class TemplateUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = None
    report_type: str | None = Field(default=None, pattern="^(monthly|quarterly|yearly|custom|executive_summary)$")
    html_template: str | None = Field(default=None, min_length=10)
    selected_fields: list[str] | None = None
    selected_sections: list[str] | None = None
    is_active: bool | None = None


class ScheduleCreateRequest(BaseModel):
    client_id: uuid.UUID
    template_id: uuid.UUID
    name: str = Field(min_length=2, max_length=200)
    frequency: str = Field(default="monthly", pattern="^(monthly|quarterly|yearly)$")
    timezone: str = Field(default="UTC", max_length=64)
    included_system_ids: list[uuid.UUID] = Field(default_factory=list)
    output_format: str = Field(default="html", pattern="^(html)$")
    is_active: bool = True


class ReportGenerateRequest(BaseModel):
    client_id: uuid.UUID
    template_id: uuid.UUID | None = None
    report_type: str = Field(default="monthly", pattern="^(monthly|quarterly|yearly|custom|executive_summary)$")
    title: str | None = None
    period_start: datetime | None = None
    period_end: datetime | None = None
    system_ids: list[uuid.UUID] = Field(default_factory=list)


def _serialize_template(t: ReportTemplate) -> dict[str, Any]:
    return {
        "id": str(t.id),
        "client_id": str(t.client_id) if t.client_id else None,
        "name": t.name,
        "description": t.description,
        "report_type": t.report_type,
        "html_template": t.html_template,
        "selected_fields": t.selected_fields or [],
        "selected_sections": t.selected_sections or [],
        "is_default": t.is_default,
        "is_active": t.is_active,
        "version": t.version,
        "created_at": t.created_at.isoformat(),
        "updated_at": t.updated_at.isoformat(),
    }


def _serialize_schedule(s: ReportSchedule) -> dict[str, Any]:
    return {
        "id": str(s.id),
        "client_id": str(s.client_id),
        "template_id": str(s.template_id),
        "name": s.name,
        "frequency": s.frequency,
        "timezone": s.timezone,
        "included_system_ids": s.included_system_ids or [],
        "output_format": s.output_format,
        "is_active": s.is_active,
        "next_run_at": s.next_run_at.isoformat(),
        "last_run_at": s.last_run_at.isoformat() if s.last_run_at else None,
        "created_at": s.created_at.isoformat(),
    }


def _serialize_run(r: ReportRun, include_html: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": str(r.id),
        "client_id": str(r.client_id),
        "schedule_id": str(r.schedule_id) if r.schedule_id else None,
        "template_id": str(r.template_id),
        "template_version": r.template_version,
        "report_type": r.report_type,
        "title": r.title,
        "period_start": r.period_start.isoformat(),
        "period_end": r.period_end.isoformat(),
        "status": r.status,
        "error_message": r.error_message,
        "created_at": r.created_at.isoformat(),
        "completed_at": r.completed_at.isoformat() if r.completed_at else None,
    }
    if include_html:
        out["rendered_html"] = r.rendered_html
        out["snapshot_data"] = r.snapshot_data
    return out


@router.get("/reports/fields")
def list_report_fields(_: InternalUser = Depends(require_permission("findings.read"))) -> dict[str, Any]:
    return {"fields": REPORT_FIELD_REGISTRY}


@router.get("/report-templates")
def list_report_templates(
    client_id: uuid.UUID | None = Query(default=None),
    include_inactive: bool = Query(default=False),
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    ensure_default_cypraon_template(db)
    stmt = select(ReportTemplate)
    if not include_inactive:
        stmt = stmt.where(ReportTemplate.is_active.is_(True))
    if client_id is not None:
        assert_client_access(db, user, client_id)
        stmt = stmt.where((ReportTemplate.client_id == client_id) | (ReportTemplate.client_id.is_(None)))
    rows = db.scalars(stmt.order_by(ReportTemplate.is_default.desc(), ReportTemplate.created_at.desc())).all()
    return [_serialize_template(t) for t in rows]


@router.post("/report-templates", status_code=status.HTTP_201_CREATED)
def create_report_template(
    payload: TemplateCreateRequest,
    user: InternalUser = Depends(require_permission("findings.create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if payload.client_id is not None:
        assert_client_access(db, user, payload.client_id)
    tpl = ReportTemplate(
        client_id=payload.client_id,
        name=payload.name,
        description=payload.description,
        report_type=payload.report_type,
        html_template=sanitize_html_template(payload.html_template),
        selected_fields=payload.selected_fields,
        selected_sections=payload.selected_sections,
        is_default=False,
        is_active=payload.is_active,
        version=1,
        created_by_id=user.id,
    )
    db.add(tpl)
    db.commit()
    db.refresh(tpl)
    return _serialize_template(tpl)


@router.patch("/report-templates/{template_id}")
def update_report_template(
    template_id: uuid.UUID,
    payload: TemplateUpdateRequest,
    user: InternalUser = Depends(require_permission("findings.update")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    tpl = db.get(ReportTemplate, template_id)
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report template not found")
    if tpl.client_id is not None:
        assert_client_access(db, user, tpl.client_id)
    elif not is_global_org_role(db, user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only Super Admin can modify global templates")

    if payload.name is not None:
        tpl.name = payload.name
    if payload.description is not None:
        tpl.description = payload.description
    if payload.report_type is not None:
        tpl.report_type = payload.report_type
    if payload.html_template is not None:
        tpl.html_template = sanitize_html_template(payload.html_template)
        tpl.version += 1
    if payload.selected_fields is not None:
        tpl.selected_fields = payload.selected_fields
    if payload.selected_sections is not None:
        tpl.selected_sections = payload.selected_sections
    if payload.is_active is not None:
        tpl.is_active = payload.is_active
    tpl.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(tpl)
    return _serialize_template(tpl)


@router.post("/report-templates/{template_id}/duplicate", status_code=status.HTTP_201_CREATED)
def duplicate_report_template(
    template_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("findings.create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    src = db.get(ReportTemplate, template_id)
    if not src:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report template not found")
    copy = ReportTemplate(
        client_id=src.client_id,
        name=f"{src.name} (Copy)",
        description=src.description,
        report_type=src.report_type,
        html_template=src.html_template,
        selected_fields=list(src.selected_fields or []),
        selected_sections=list(src.selected_sections or []),
        is_default=False,
        is_active=True,
        version=1,
        created_by_id=user.id,
    )
    db.add(copy)
    db.commit()
    db.refresh(copy)
    return _serialize_template(copy)


@router.delete("/report-templates/{template_id}")
def delete_report_template(
    template_id: uuid.UUID,
    mode: str = Query(default="soft", pattern="^(soft|hard)$"),
    user: InternalUser = Depends(require_permission("findings.update")),
    db: Session = Depends(get_db),
) -> dict[str, bool | str]:
    tpl = db.get(ReportTemplate, template_id)
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report template not found")
    if tpl.client_id is not None:
        assert_client_access(db, user, tpl.client_id)
    elif not is_global_org_role(db, user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only Super Admin can delete global templates")
    if tpl.is_default:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot delete the default report template")

    if mode == "soft":
        tpl.is_active = False
        tpl.updated_at = datetime.now(timezone.utc)
        db.commit()
        return {"deleted": True, "mode": "soft"}

    has_runs = db.scalar(select(ReportRun.id).where(ReportRun.template_id == template_id).limit(1))
    has_schedules = db.scalar(select(ReportSchedule.id).where(ReportSchedule.template_id == template_id).limit(1))
    if has_runs or has_schedules:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot permanently delete template because existing report runs or schedules reference it. Archive (soft delete) it instead.",
        )

    db.delete(tpl)
    db.commit()
    return {"deleted": True, "mode": "hard"}


@router.post("/report-templates/{template_id}/preview")
def preview_report_template(
    template_id: uuid.UUID,
    client_id: uuid.UUID = Query(...),
    report_type: str = Query(default="monthly"),
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    assert_client_access(db, user, client_id)
    client = db.get(Client, client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found")
    tpl = db.get(ReportTemplate, template_id)
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report template not found")
    p_start, p_end, _ = compute_reporting_period(report_type)
    snapshot = build_client_report_snapshot(
        db,
        client=client,
        period_start=p_start,
        period_end=p_end,
        report_type=report_type,
        template_version=tpl.version,
    )
    return {"html": render_report_html(tpl.html_template, snapshot)}


@router.get("/report-schedules")
def list_report_schedules(
    client_id: uuid.UUID | None = Query(default=None),
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = select(ReportSchedule)
    if client_id is not None:
        assert_client_access(db, user, client_id)
        stmt = stmt.where(ReportSchedule.client_id == client_id)
    rows = db.scalars(stmt.order_by(ReportSchedule.created_at.desc())).all()
    return [_serialize_schedule(s) for s in rows]


@router.post("/report-schedules", status_code=status.HTTP_201_CREATED)
def create_report_schedule(
    payload: ScheduleCreateRequest,
    user: InternalUser = Depends(require_permission("findings.create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    assert_client_access(db, user, payload.client_id)
    tpl = db.get(ReportTemplate, payload.template_id)
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")
    sched = ReportSchedule(
        client_id=payload.client_id,
        template_id=payload.template_id,
        name=payload.name,
        frequency=payload.frequency,
        timezone=payload.timezone,
        included_system_ids=[str(sid) for sid in payload.included_system_ids],
        output_format=payload.output_format,
        is_active=payload.is_active,
        next_run_at=datetime.now(timezone.utc),
        created_by_id=user.id,
    )
    db.add(sched)
    db.commit()
    db.refresh(sched)
    return _serialize_schedule(sched)


@router.delete("/report-schedules/{schedule_id}")
def delete_report_schedule(
    schedule_id: uuid.UUID,
    mode: str = Query(default="hard", pattern="^(soft|hard)$"),
    user: InternalUser = Depends(require_permission("findings.update")),
    db: Session = Depends(get_db),
) -> dict[str, bool | str]:
    sched = db.get(ReportSchedule, schedule_id)
    if not sched:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Schedule not found")
    assert_client_access(db, user, sched.client_id)
    if mode == "soft":
        sched.is_active = False
        db.commit()
        return {"deleted": True, "mode": "soft"}
    db.delete(sched)
    db.commit()
    return {"deleted": True, "mode": "hard"}


@router.delete("/report-runs/{run_id}")
def delete_report_run(
    run_id: uuid.UUID,
    mode: str = Query(default="soft", pattern="^(soft|hard)$"),
    user: InternalUser = Depends(require_permission("findings.update")),
    db: Session = Depends(get_db),
) -> dict[str, bool | str]:
    run = db.get(ReportRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report run not found")
    assert_client_access(db, user, run.client_id)
    if mode == "soft":
        run.status = "archived"
        db.commit()
        return {"deleted": True, "mode": "soft"}
    db.delete(run)
    db.commit()
    return {"deleted": True, "mode": "hard"}


@router.post("/report-schedules/{schedule_id}/run-now")
def run_schedule_now(
    schedule_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("findings.create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    sched = db.get(ReportSchedule, schedule_id)
    if not sched:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Schedule not found")
    assert_client_access(db, user, sched.client_id)
    client = db.get(Client, sched.client_id)
    tpl = db.get(ReportTemplate, sched.template_id)
    if not client or not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client or template missing")

    p_start, p_end, p_label = compute_reporting_period(sched.frequency)
    idem_key = f"sched-{sched.id}-{p_start.date().isoformat()}-{p_end.date().isoformat()}"
    sys_ids = [uuid.UUID(s) for s in (sched.included_system_ids or [])]
    run, deduplicated = execute_report_run(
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
        generated_by_id=user.id,
    )
    sched.last_run_at = datetime.now(timezone.utc)
    sched.next_run_at = advance_schedule_next_run(sched)
    db.commit()
    return {"deduplicated": deduplicated, "run": _serialize_run(run)}


@router.get("/report-runs")
def list_report_runs(
    client_id: uuid.UUID | None = Query(default=None),
    report_type: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = select(ReportRun)
    if client_id is not None:
        assert_client_access(db, user, client_id)
        stmt = stmt.where(ReportRun.client_id == client_id)
    if report_type:
        stmt = stmt.where(ReportRun.report_type == report_type)
    if status_filter:
        stmt = stmt.where(ReportRun.status == status_filter)
    rows = db.scalars(stmt.order_by(ReportRun.created_at.desc()).limit(100)).all()
    return [_serialize_run(r) for r in rows]


@router.post("/report-runs/generate", status_code=status.HTTP_201_CREATED)
def generate_report_run(
    payload: ReportGenerateRequest,
    user: InternalUser = Depends(require_permission("findings.create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    assert_client_access(db, user, payload.client_id)
    client = db.get(Client, payload.client_id)
    if not client:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Client not found")
    tpl = db.get(ReportTemplate, payload.template_id) if payload.template_id else ensure_default_cypraon_template(db)
    if not tpl:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Template not found")

    if payload.period_start and payload.period_end:
        p_start, p_end = payload.period_start, payload.period_end
        p_label = f"{p_start.date().isoformat()} to {p_end.date().isoformat()}"
    else:
        p_start, p_end, p_label = compute_reporting_period(payload.report_type)

    title = payload.title or f"{client.company_name} — {payload.report_type.replace('_', ' ').title()} Report ({p_label})"
    idem_key = f"manual-{client.id}-{tpl.id}-{payload.report_type}-{p_start.date().isoformat()}-{p_end.date().isoformat()}-{uuid.uuid4().hex[:8]}"
    run, _ = execute_report_run(
        db,
        client=client,
        template=tpl,
        report_type=payload.report_type,
        period_start=p_start,
        period_end=p_end,
        idempotency_key=idem_key,
        title=title,
        system_ids=payload.system_ids or None,
        generated_by_id=user.id,
    )
    return _serialize_run(run, include_html=True)


@router.get("/report-runs/{run_id}")
def get_report_run(
    run_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    run = db.get(ReportRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report run not found")
    assert_client_access(db, user, run.client_id)
    return _serialize_run(run, include_html=True)


@router.get("/report-runs/{run_id}/download")
def download_report_run(
    run_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> Response:
    run = db.get(ReportRun, run_id)
    if not run:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report run not found")
    assert_client_access(db, user, run.client_id)
    content = run.rendered_html or "<p>Report has no rendered content.</p>"
    filename = f"cypraon-report-{run.report_type}-{run.period_start.date().isoformat()}.html"
    return Response(
        content=content,
        media_type="text/html; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
