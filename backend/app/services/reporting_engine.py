from __future__ import annotations

import calendar
import html
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.audit_management import Alert, AuditFinding
from app.models.events import AuditEvent
from app.models.organization import Client, ClientContact, ConnectedSystem, Connector
from app.models.reporting import ReportRun, ReportSchedule, ReportTemplate
from app.services.realtime_alerts import notify_users, resolve_alert_recipients

REPORT_FIELD_REGISTRY: list[dict[str, str]] = [
    {"key": "client.company_name", "label": "Client Name", "group": "Client", "type": "string", "description": "Official client organization name"},
    {"key": "client.client_code", "label": "Client Code", "group": "Client", "type": "string", "description": "Unique client identifier code"},
    {"key": "client.status", "label": "Client Status", "group": "Client", "type": "string", "description": "Current client lifecycle status"},
    {"key": "client.primary_contact", "label": "Primary Contact", "group": "Client", "type": "string", "description": "Primary client contact name and email"},
    {"key": "period.label", "label": "Reporting Period", "group": "Period", "type": "string", "description": "Human-readable reporting period"},
    {"key": "period.start", "label": "Period Start", "group": "Period", "type": "date", "description": "ISO start date of reporting window"},
    {"key": "period.end", "label": "Period End", "group": "Period", "type": "date", "description": "ISO end date of reporting window"},
    {"key": "report.generated_at", "label": "Generated At", "group": "Metadata", "type": "datetime", "description": "UTC timestamp of report generation"},
    {"key": "report.type", "label": "Report Type", "group": "Metadata", "type": "string", "description": "Monthly, quarterly, yearly, or custom"},
    {"key": "report.template_version", "label": "Template Version", "group": "Metadata", "type": "number", "description": "Frozen template version used"},
    {"key": "systems.total", "label": "Total Systems", "group": "Systems", "type": "number", "description": "Total connected systems in scope"},
    {"key": "systems.active", "label": "Active Systems", "group": "Systems", "type": "number", "description": "Systems with active status"},
    {"key": "events.total", "label": "Total Audit Events", "group": "Audit Events", "type": "number", "description": "Audit events recorded in period"},
    {"key": "alerts.total", "label": "Total Alerts", "group": "Alerts", "type": "number", "description": "Security alerts triggered in period"},
    {"key": "alerts.open", "label": "Open Alerts", "group": "Alerts", "type": "number", "description": "Unresolved alerts"},
    {"key": "alerts.critical", "label": "Critical Alerts", "group": "Alerts", "type": "number", "description": "Critical severity alerts"},
    {"key": "findings.total", "label": "Total Findings", "group": "Findings", "type": "number", "description": "Audit findings in period"},
    {"key": "findings.open", "label": "Open Findings", "group": "Findings", "type": "number", "description": "Findings awaiting remediation"},
    {"key": "findings.resolved", "label": "Resolved Findings", "group": "Findings", "type": "number", "description": "Verified or closed findings"},
    {"key": "summary.executive", "label": "Executive Summary", "group": "Summary", "type": "text", "description": "Automated operational summary"},
    {"key": "summary.recommendations", "label": "Recommendations", "group": "Summary", "type": "text", "description": "Actionable remediation guidance"},
]

ALLOWED_FIELD_KEYS = {f["key"] for f in REPORT_FIELD_REGISTRY}

DEFAULT_CYPRAON_HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>{{client.company_name}} — Cypraon Audit &amp; Monitoring Report</title>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  body { font-family: 'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif; color: #0F172A; background: #FFFFFF; margin: 0; padding: 24px; font-size: 12.5px; line-height: 1.5; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #102B3F; padding-bottom: 14px; margin-bottom: 20px; }
  .brand { font-size: 11px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #0F766E; }
  .title { font-size: 22px; font-weight: 700; color: #102B3F; margin: 4px 0 2px; }
  .meta { font-size: 11.5px; color: #475569; text-align: right; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 20px; }
  .kpi { border: 1px solid #E2E8F0; border-radius: 6px; padding: 10px 12px; background: #F8FAFC; }
  .kpi-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; color: #64748B; font-weight: 600; }
  .kpi-val { font-size: 20px; font-weight: 700; color: #102B3F; margin-top: 2px; }
  h2 { font-size: 14px; font-weight: 700; color: #102B3F; border-left: 3px solid #0F766E; padding-left: 8px; margin: 20px 0 8px; }
  p { margin: 0 0 10px; color: #334155; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 11.5px; page-break-inside: auto; }
  th { background: #F1F5F9; color: #475569; text-align: left; padding: 7px 8px; border-bottom: 1px solid #CBD5E1; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; }
  td { padding: 7px 8px; border-bottom: 1px solid #E2E8F0; vertical-align: top; word-break: break-word; }
  tr { page-break-inside: avoid; }
  .footer { margin-top: 24px; padding-top: 10px; border-top: 1px solid #E2E8F0; font-size: 10.5px; color: #64748B; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="brand">CYPRAON CONTINUOUS AUDIT PLATFORM</div>
      <div class="title">{{client.company_name}} — {{report.type}} Audit Report</div>
      <div style="font-size:12px;color:#475569;">Client Code: {{client.client_code}} · Contact: {{client.primary_contact}}</div>
    </div>
    <div class="meta">
      <div><strong>Period:</strong> {{period.label}}</div>
      <div><strong>Generated:</strong> {{report.generated_at}}</div>
      <div><strong>Template v{{report.template_version}}</strong></div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">Connected Systems</div><div class="kpi-val">{{systems.total}}</div></div>
    <div class="kpi"><div class="kpi-label">Audit Events</div><div class="kpi-val">{{events.total}}</div></div>
    <div class="kpi"><div class="kpi-label">Alerts (Open)</div><div class="kpi-val">{{alerts.total}} ({{alerts.open}})</div></div>
    <div class="kpi"><div class="kpi-label">Findings (Open)</div><div class="kpi-val">{{findings.total}} ({{findings.open}})</div></div>
  </div>

  <h2>Executive Summary</h2>
  <p>{{summary.executive}}</p>

  <h2>Connected Systems Overview</h2>
  {{systems_table}}

  <h2>Security Alerts Summary</h2>
  {{alerts_table}}

  <h2>Findings &amp; Remediation Status</h2>
  {{findings_table}}

  <h2>Recommendations</h2>
  <p>{{summary.recommendations}}</p>

  <div class="footer">
    <span>CONFIDENTIAL — Prepared for {{client.company_name}}</span>
    <span>Cypraon / VERIDOX Audit Reporting Engine</span>
  </div>
</body>
</html>"""

_SCRIPT_RE = re.compile(r"<script\b[^>]*>.*?</script>", re.IGNORECASE | re.DOTALL)
_IFRAME_RE = re.compile(r"<iframe\b[^>]*>.*?</iframe>", re.IGNORECASE | re.DOTALL)
_EVENT_ATTR_RE = re.compile(r"""\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)""", re.IGNORECASE)
_JS_URI_RE = re.compile(r"javascript\s*:", re.IGNORECASE)
_PLACEHOLDER_RE = re.compile(r"\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}")


def sanitize_html_template(raw_html: str) -> str:
    cleaned = _SCRIPT_RE.sub("", raw_html)
    cleaned = _IFRAME_RE.sub("", cleaned)
    cleaned = _EVENT_ATTR_RE.sub("", cleaned)
    cleaned = _JS_URI_RE.sub("", cleaned)
    return cleaned


def ensure_default_cypraon_template(db: Session) -> ReportTemplate:
    existing = db.scalar(
        select(ReportTemplate)
        .where(ReportTemplate.is_default.is_(True), ReportTemplate.client_id.is_(None))
        .limit(1)
    )
    if existing:
        return existing

    tpl = ReportTemplate(
        client_id=None,
        name="Cypraon Default Executive Audit Template",
        description="Standardized Cypraon white-theme audit & continuous monitoring report template.",
        report_type="monthly",
        html_template=DEFAULT_CYPRAON_HTML_TEMPLATE,
        selected_fields=[f["key"] for f in REPORT_FIELD_REGISTRY],
        selected_sections=["executive_summary", "connected_systems", "alerts", "findings", "recommendations"],
        is_default=True,
        is_active=True,
        version=1,
    )
    db.add(tpl)
    db.commit()
    db.refresh(tpl)
    return tpl


def compute_reporting_period(
    frequency: str,
    ref_dt: datetime | None = None,
) -> tuple[datetime, datetime, str]:
    now = ref_dt or datetime.now(timezone.utc)
    freq = frequency.lower()
    if freq == "monthly":
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        last_day = calendar.monthrange(start.year, start.month)[1]
        end = start.replace(day=last_day, hour=23, minute=59, second=59, microsecond=0)
        label = start.strftime("%B %Y")
    elif freq == "quarterly":
        q_start_month = ((now.month - 1) // 3) * 3 + 1
        start = now.replace(month=q_start_month, day=1, hour=0, minute=0, second=0, microsecond=0)
        q_end_month = q_start_month + 2
        last_day = calendar.monthrange(start.year, q_end_month)[1]
        end = start.replace(month=q_end_month, day=last_day, hour=23, minute=59, second=59, microsecond=0)
        q_num = ((now.month - 1) // 3) + 1
        label = f"Q{q_num} {start.year}"
    elif freq == "yearly":
        start = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
        end = now.replace(month=12, day=31, hour=23, minute=59, second=59, microsecond=0)
        label = f"FY {start.year}"
    else:
        start = (now - timedelta(days=30)).replace(hour=0, minute=0, second=0, microsecond=0)
        end = now.replace(hour=23, minute=59, second=59, microsecond=0)
        label = f"{start.date().isoformat()} to {end.date().isoformat()}"
    return start, end, label


def build_client_report_snapshot(
    db: Session,
    *,
    client: Client,
    period_start: datetime,
    period_end: datetime,
    report_type: str,
    template_version: int,
    system_ids: list[uuid.UUID] | None = None,
) -> dict[str, Any]:
    contact = db.scalar(
        select(ClientContact)
        .where(ClientContact.client_id == client.id)
        .order_by(ClientContact.is_primary.desc())
        .limit(1)
    )
    contact_str = f"{contact.full_name} ({contact.email or 'no email'})" if contact else "Not specified"

    sys_stmt = select(ConnectedSystem).where(ConnectedSystem.client_id == client.id)
    if system_ids:
        sys_stmt = sys_stmt.where(ConnectedSystem.id.in_(system_ids))
    systems = db.scalars(sys_stmt.order_by(ConnectedSystem.name.asc())).all()
    scoped_sys_ids = [s.id for s in systems]

    connectors_by_sys: dict[uuid.UUID, list[Connector]] = {}
    if scoped_sys_ids:
        for conn in db.scalars(select(Connector).where(Connector.system_id.in_(scoped_sys_ids))).all():
            connectors_by_sys.setdefault(conn.system_id, []).append(conn)

    ev_stmt = select(func.count(AuditEvent.id)).where(
        AuditEvent.client_id == client.id,
        AuditEvent.observed_at >= period_start,
        AuditEvent.observed_at <= period_end,
    )
    if scoped_sys_ids and system_ids:
        ev_stmt = ev_stmt.where(AuditEvent.system_id.in_(scoped_sys_ids))
    events_total = int(db.scalar(ev_stmt) or 0)

    al_stmt = select(Alert).where(
        Alert.client_id == client.id,
        Alert.created_at >= period_start,
        Alert.created_at <= period_end,
    )
    if scoped_sys_ids and system_ids:
        al_stmt = al_stmt.where(Alert.system_id.in_(scoped_sys_ids))
    alerts = db.scalars(al_stmt.order_by(Alert.created_at.desc()).limit(50)).all()

    fn_stmt = select(AuditFinding).where(
        AuditFinding.client_id == client.id,
        AuditFinding.created_at >= period_start,
        AuditFinding.created_at <= period_end,
    )
    if scoped_sys_ids and system_ids:
        fn_stmt = fn_stmt.where(AuditFinding.system_id.in_(scoped_sys_ids))
    findings = db.scalars(fn_stmt.order_by(AuditFinding.created_at.desc()).limit(50)).all()

    open_alerts = sum(1 for a in alerts if a.status == "open")
    critical_alerts = sum(1 for a in alerts if a.severity == "critical")
    open_findings = sum(1 for f in findings if f.status not in ("resolved", "verified", "closed"))
    resolved_findings = len(findings) - open_findings
    active_systems = sum(1 for s in systems if s.status == "active")

    period_label = f"{period_start.date().isoformat()} to {period_end.date().isoformat()}"
    exec_summary = (
        f"During {period_label}, {len(systems)} connected system(s) ({active_systems} active) were monitored for {client.company_name}. "
        f"A total of {events_total:,} immutable audit event(s) were ingested, resulting in {len(alerts)} security alert(s) "
        f"({open_alerts} open, {critical_alerts} critical) and {len(findings)} audit finding(s) ({open_findings} open)."
    )
    recommendations = (
        "Prioritize triage of open critical/high alerts and complete remediation on open findings."
        if (open_alerts > 0 or open_findings > 0)
        else "All monitored controls and findings are currently in good standing. Continue scheduled continuous monitoring."
    )

    return {
        "fields": {
            "client.company_name": client.company_name,
            "client.client_code": client.client_code,
            "client.status": client.status,
            "client.primary_contact": contact_str,
            "period.label": period_label,
            "period.start": period_start.date().isoformat(),
            "period.end": period_end.date().isoformat(),
            "report.generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
            "report.type": report_type.replace("_", " ").title(),
            "report.template_version": str(template_version),
            "systems.total": str(len(systems)),
            "systems.active": str(active_systems),
            "events.total": f"{events_total:,}",
            "alerts.total": str(len(alerts)),
            "alerts.open": str(open_alerts),
            "alerts.critical": str(critical_alerts),
            "findings.total": str(len(findings)),
            "findings.open": str(open_findings),
            "findings.resolved": str(resolved_findings),
            "summary.executive": exec_summary,
            "summary.recommendations": recommendations,
        },
        "systems": [
            {
                "name": s.name,
                "system_type": s.system_type,
                "hosting_model": s.hosting_model,
                "status": s.status,
                "connectors": ", ".join(c.connector_type for c in connectors_by_sys.get(s.id, [])) or "None",
            }
            for s in systems
        ],
        "alerts": [
            {
                "rule_code": a.rule_code,
                "severity": a.severity,
                "title": a.title,
                "status": a.status,
                "created_at": a.created_at.strftime("%Y-%m-%d %H:%M"),
            }
            for a in alerts
        ],
        "findings": [
            {
                "title": f.title,
                "category": f.category,
                "severity": f.severity,
                "status": f.status,
                "recommendation": f.recommendation or "—",
            }
            for f in findings
        ],
    }


def _render_html_table(headers: list[str], rows: list[list[str]], empty_msg: str) -> str:
    if not rows:
        return f"<p style='color:#64748B;font-style:italic;'>{html.escape(empty_msg)}</p>"
    ths = "".join(f"<th>{html.escape(h)}</th>" for h in headers)
    trs = "".join(
        "<tr>" + "".join(f"<td>{html.escape(str(cell))}</td>" for cell in row) + "</tr>"
        for row in rows
    )
    return f"<table><thead><tr>{ths}</tr></thead><tbody>{trs}</tbody></table>"


def render_report_html(template_html: str, snapshot: dict[str, Any]) -> str:
    safe_tpl = sanitize_html_template(template_html)
    fields: dict[str, str] = snapshot.get("fields", {})

    sys_table = _render_html_table(
        ["System", "Type", "Hosting", "Status", "Connectors"],
        [[s["name"], s["system_type"], s["hosting_model"], s["status"], s["connectors"]] for s in snapshot.get("systems", [])],
        "No connected systems in scope for this period.",
    )
    alert_table = _render_html_table(
        ["Rule", "Severity", "Title", "Status", "Created"],
        [[a["rule_code"], a["severity"].upper(), a["title"], a["status"], a["created_at"]] for a in snapshot.get("alerts", [])],
        "No security alerts triggered during this reporting period.",
    )
    finding_table = _render_html_table(
        ["Title", "Category", "Severity", "Status", "Recommendation"],
        [[f["title"], f["category"], f["severity"].upper(), f["status"], f["recommendation"]] for f in snapshot.get("findings", [])],
        "No audit findings recorded during this reporting period.",
    )

    def _replace(match: re.Match[str]) -> str:
        key = match.group(1)
        if key == "systems_table":
            return sys_table
        if key == "alerts_table":
            return alert_table
        if key == "findings_table":
            return finding_table
        if key in ALLOWED_FIELD_KEYS and key in fields:
            return html.escape(str(fields[key]))
        return ""

    return _PLACEHOLDER_RE.sub(_replace, safe_tpl)


def execute_report_run(
    db: Session,
    *,
    client: Client,
    template: ReportTemplate,
    report_type: str,
    period_start: datetime,
    period_end: datetime,
    idempotency_key: str,
    title: str,
    schedule_id: uuid.UUID | None = None,
    system_ids: list[uuid.UUID] | None = None,
    generated_by_id: uuid.UUID | None = None,
) -> tuple[ReportRun, bool]:
    existing = db.scalar(select(ReportRun).where(ReportRun.idempotency_key == idempotency_key))
    if existing:
        return existing, True

    run = ReportRun(
        client_id=client.id,
        schedule_id=schedule_id,
        template_id=template.id,
        template_version=template.version,
        report_type=report_type,
        title=title,
        period_start=period_start,
        period_end=period_end,
        idempotency_key=idempotency_key,
        status="running",
        generated_by_id=generated_by_id,
    )
    db.add(run)
    db.flush()

    try:
        snapshot = build_client_report_snapshot(
            db,
            client=client,
            period_start=period_start,
            period_end=period_end,
            report_type=report_type,
            template_version=template.version,
            system_ids=system_ids,
        )
        rendered = render_report_html(template.html_template, snapshot)
        run.snapshot_data = snapshot
        run.rendered_html = rendered
        run.status = "completed"
        run.completed_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(run)

        try:
            recipients = resolve_alert_recipients(db)
            notify_users(
                db,
                user_ids=recipients,
                title=f"Report ready: {run.title}",
                message=f"{client.company_name} ({report_type}) report generated successfully.",
                severity="info",
                category="report_completed",
                link_url="/reports",
                metadata={"report_run_id": str(run.id), "client_id": str(client.id)},
            )
        except Exception:
            pass
    except Exception as exc:
        run.status = "failed"
        run.error_message = str(exc)
        db.commit()
        db.refresh(run)

    return run, False


def advance_schedule_next_run(schedule: ReportSchedule, from_dt: datetime | None = None) -> datetime:
    base = from_dt or datetime.now(timezone.utc)
    freq = schedule.frequency.lower()
    if freq == "monthly":
        month = base.month + 1
        year = base.year + (1 if month > 12 else 0)
        month = 1 if month > 12 else month
        return base.replace(year=year, month=month, day=1, hour=2, minute=0, second=0, microsecond=0)
    if freq == "quarterly":
        month = base.month + 3
        year = base.year + ((month - 1) // 12)
        month = ((month - 1) % 12) + 1
        return base.replace(year=year, month=month, day=1, hour=2, minute=0, second=0, microsecond=0)
    return base.replace(year=base.year + 1, month=1, day=1, hour=2, minute=0, second=0, microsecond=0)
