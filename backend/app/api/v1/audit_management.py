from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.audit_management import (
    Alert,
    AuditFinding,
    AuditReport,
    EvidenceFile,
    FindingComment,
    FindingStatusHistory,
    Investigation,
    ReportVersion,
)
from app.models.identity import InternalUser
from app.permissions.dependencies import record_access_log, require_permission
from app.permissions.isolation import (
    assert_engagement_access,
    assert_system_access,
    get_assigned_engagement_ids,
    is_global_org_role,
)

router = APIRouter(prefix="/api/v1", tags=["audit-management"])


class EvidenceCreateRequest(BaseModel):
    system_id: uuid.UUID
    evidence_type: str
    title: str
    source: str
    related_event_ids: list[str] = Field(default_factory=list)
    storage_ref: str
    content_for_hash: str | None = None
    sha256_hash: str | None = None
    legal_hold: bool = False


class FindingCreateRequest(BaseModel):
    system_id: uuid.UUID
    title: str
    description: str
    category: str
    severity: str = Field(pattern="^(critical|high|medium|low|informational)$")
    related_event_ids: list[str] = Field(default_factory=list)
    evidence_ids: list[str] = Field(default_factory=list)
    affected_components: list[str] = Field(default_factory=list)
    root_cause: str | None = None
    recommendation: str | None = None


class FindingStatusUpdateRequest(BaseModel):
    status: str = Field(pattern="^(draft|open|under_investigation|awaiting_client_response|remediation_in_progress|resolved|verified|closed|reopened|accepted_risk)$")
    note: str | None = None


class InvestigationCreateRequest(BaseModel):
    system_id: uuid.UUID
    finding_id: uuid.UUID | None = None
    title: str
    notes: str | None = None


class AlertCreateRequest(BaseModel):
    system_id: uuid.UUID
    rule_code: str
    severity: str = "high"
    title: str
    dedup_key: str
    related_event_ids: list[str] = Field(default_factory=list)


class ReportCreateRequest(BaseModel):
    engagement_id: uuid.UUID
    report_type: str
    title: str
    content: dict[str, Any] = Field(default_factory=dict)


@router.get("/evidence")
def list_evidence(
    system_id: uuid.UUID | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    user: InternalUser = Depends(require_permission("evidence.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = select(EvidenceFile)
    if system_id:
        assert_system_access(db, user, system_id)
        stmt = stmt.where(EvidenceFile.system_id == system_id)
    elif not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        stmt = stmt.where(EvidenceFile.engagement_id.in_(eng_ids))
    rows = db.scalars(stmt.order_by(EvidenceFile.collected_at.desc()).limit(limit)).all()
    return [
        {
            "id": str(ev.id),
            "client_id": str(ev.client_id),
            "engagement_id": str(ev.engagement_id),
            "system_id": str(ev.system_id),
            "evidence_type": ev.evidence_type,
            "title": ev.title,
            "source": ev.source,
            "storage_ref": ev.storage_ref,
            "sha256_hash": ev.sha256_hash,
            "encryption_algorithm": ev.encryption_algorithm,
            "verification_status": ev.verification_status,
            "legal_hold": ev.legal_hold,
            "collected_at": ev.collected_at.isoformat(),
        }
        for ev in rows
    ]


@router.post("/evidence", status_code=status.HTTP_201_CREATED)
def create_evidence(
    payload: EvidenceCreateRequest,
    user: InternalUser = Depends(require_permission("evidence.upload")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, payload.system_id)
    digest = payload.sha256_hash or hashlib.sha256((payload.content_for_hash or payload.storage_ref).encode("utf-8")).hexdigest()
    ev = EvidenceFile(
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        system_id=system.id,
        evidence_type=payload.evidence_type,
        title=payload.title,
        source=payload.source,
        related_event_ids=payload.related_event_ids,
        storage_ref=payload.storage_ref,
        sha256_hash=digest,
        legal_hold=payload.legal_hold,
    )
    db.add(ev)
    db.commit()
    db.refresh(ev)
    return {"id": str(ev.id), "sha256_hash": ev.sha256_hash, "verification_status": ev.verification_status}


@router.get("/evidence/{evidence_id}/download")
def download_evidence_metadata(
    evidence_id: uuid.UUID,
    request: Request,
    user: InternalUser = Depends(require_permission("evidence.download")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    ev = db.get(EvidenceFile, evidence_id)
    if not ev:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evidence not found")
    assert_system_access(db, user, ev.system_id)
    record_access_log(db, action="evidence.download", status_val="success", user_id=user.id, actor_email=user.email, resource_type="evidence_file", resource_id=str(ev.id), request=request)
    return {"id": str(ev.id), "storage_ref": ev.storage_ref, "sha256_hash": ev.sha256_hash, "encryption_algorithm": ev.encryption_algorithm}


@router.get("/findings")
def list_findings(
    system_id: uuid.UUID | None = None,
    status_filter: str | None = Query(default=None, alias="status"),
    severity: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = select(AuditFinding)
    if system_id:
        assert_system_access(db, user, system_id)
        stmt = stmt.where(AuditFinding.system_id == system_id)
    elif not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        stmt = stmt.where(AuditFinding.engagement_id.in_(eng_ids))
    if status_filter:
        stmt = stmt.where(AuditFinding.status == status_filter)
    if severity:
        stmt = stmt.where(AuditFinding.severity == severity)
    rows = db.scalars(stmt.order_by(AuditFinding.created_at.desc()).limit(limit)).all()
    return [
        {
            "id": str(f.id),
            "client_id": str(f.client_id),
            "engagement_id": str(f.engagement_id),
            "system_id": str(f.system_id),
            "title": f.title,
            "description": f.description,
            "category": f.category,
            "severity": f.severity,
            "confidence": f.confidence,
            "status": f.status,
            "root_cause": f.root_cause,
            "recommendation": f.recommendation,
            "related_event_ids": f.related_event_ids,
            "created_at": f.created_at.isoformat(),
            "updated_at": f.updated_at.isoformat(),
        }
        for f in rows
    ]


@router.get("/findings/{finding_id}")
def get_finding_detail(
    finding_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    f = db.get(AuditFinding, finding_id)
    if not f:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Finding not found")
    assert_system_access(db, user, f.system_id)
    history = db.scalars(
        select(FindingStatusHistory)
        .where(FindingStatusHistory.finding_id == f.id)
        .order_by(FindingStatusHistory.changed_at.asc())
    ).all()
    return {
        "id": str(f.id),
        "client_id": str(f.client_id),
        "engagement_id": str(f.engagement_id),
        "system_id": str(f.system_id),
        "title": f.title,
        "description": f.description,
        "category": f.category,
        "severity": f.severity,
        "confidence": f.confidence,
        "status": f.status,
        "root_cause": f.root_cause,
        "recommendation": f.recommendation,
        "related_event_ids": f.related_event_ids,
        "created_at": f.created_at.isoformat(),
        "updated_at": f.updated_at.isoformat(),
        "history": [
            {
                "id": str(h.id),
                "from_status": h.from_status,
                "to_status": h.to_status,
                "note": h.note,
                "changed_at": h.changed_at.isoformat(),
            }
            for h in history
        ],
    }


@router.post("/findings", status_code=status.HTTP_201_CREATED)
def create_finding(
    payload: FindingCreateRequest,
    user: InternalUser = Depends(require_permission("findings.create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, payload.system_id)
    finding = AuditFinding(
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        system_id=system.id,
        title=payload.title,
        description=payload.description,
        category=payload.category,
        severity=payload.severity,
        related_event_ids=payload.related_event_ids,
        evidence_ids=payload.evidence_ids,
        affected_components=payload.affected_components,
        root_cause=payload.root_cause,
        recommendation=payload.recommendation,
        assigned_auditor_id=user.id,
    )
    db.add(finding)
    db.flush()
    db.add(FindingStatusHistory(finding_id=finding.id, from_status=None, to_status="open", changed_by_id=user.id))
    db.commit()
    db.refresh(finding)
    return {"id": str(finding.id), "status": finding.status, "severity": finding.severity}


@router.patch("/findings/{finding_id}/status")
def update_finding_status(
    finding_id: uuid.UUID,
    payload: FindingStatusUpdateRequest,
    user: InternalUser = Depends(require_permission("findings.update")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    finding = db.get(AuditFinding, finding_id)
    if not finding:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Finding not found")
    assert_system_access(db, user, finding.system_id)
    prev = finding.status
    finding.status = payload.status
    db.add(FindingStatusHistory(finding_id=finding.id, from_status=prev, to_status=payload.status, changed_by_id=user.id, note=payload.note))
    db.commit()
    return {"id": str(finding.id), "from_status": prev, "to_status": finding.status}


class InvestigationUpdateRequest(BaseModel):
    status: str | None = Field(default=None, pattern="^(open|in_progress|closed)$")
    root_cause: str | None = None
    notes: str | None = None


@router.get("/investigations")
def list_investigations(
    system_id: uuid.UUID | None = None,
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = select(Investigation)
    if system_id:
        assert_system_access(db, user, system_id)
        stmt = stmt.where(Investigation.system_id == system_id)
    elif not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        stmt = stmt.where(Investigation.engagement_id.in_(eng_ids))
    rows = db.scalars(stmt.order_by(Investigation.created_at.desc()).limit(100)).all()
    return [
        {
            "id": str(i.id),
            "system_id": str(i.system_id),
            "finding_id": str(i.finding_id) if i.finding_id else None,
            "title": i.title,
            "status": i.status,
            "root_cause": i.root_cause,
            "notes": i.notes,
            "created_at": i.created_at.isoformat(),
            "closed_at": i.closed_at.isoformat() if i.closed_at else None,
        }
        for i in rows
    ]


@router.patch("/investigations/{investigation_id}")
def update_investigation(
    investigation_id: uuid.UUID,
    payload: InvestigationUpdateRequest,
    user: InternalUser = Depends(require_permission("findings.update")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    inv = db.get(Investigation, investigation_id)
    if not inv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Investigation not found")
    assert_system_access(db, user, inv.system_id)
    if payload.status is not None:
        inv.status = payload.status
        if payload.status == "closed":
            inv.closed_at = datetime.now(timezone.utc)
    if payload.root_cause is not None:
        inv.root_cause = payload.root_cause
    if payload.notes is not None:
        inv.notes = payload.notes
    db.commit()
    return {"id": str(inv.id), "status": inv.status}


@router.post("/investigations", status_code=status.HTTP_201_CREATED)
def create_investigation(
    payload: InvestigationCreateRequest,
    user: InternalUser = Depends(require_permission("findings.create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, payload.system_id)
    inv = Investigation(
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        system_id=system.id,
        finding_id=payload.finding_id,
        title=payload.title,
        notes=payload.notes,
        investigator_id=user.id,
    )
    db.add(inv)
    db.commit()
    db.refresh(inv)
    return {"id": str(inv.id), "status": inv.status}


@router.post("/alerts", status_code=status.HTTP_201_CREATED)
def trigger_alert(
    payload: AlertCreateRequest,
    user: InternalUser = Depends(require_permission("findings.create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, payload.system_id)
    existing = db.scalar(select(Alert).where(Alert.system_id == system.id, Alert.dedup_key == payload.dedup_key, Alert.status == "open"))
    if existing:
        return {"id": str(existing.id), "deduplicated": True, "status": existing.status}
    alert = Alert(
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        system_id=system.id,
        rule_code=payload.rule_code,
        severity=payload.severity,
        title=payload.title,
        dedup_key=payload.dedup_key,
        related_event_ids=payload.related_event_ids,
    )
    db.add(alert)
    db.commit()
    db.refresh(alert)
    try:
        from app.services.realtime_alerts import notify_users, resolve_alert_recipients

        recipients = resolve_alert_recipients(db, system.engagement_id)
        notify_users(
            db,
            user_ids=recipients,
            title=alert.title,
            message=f"Rule {alert.rule_code} triggered on {system.name}.",
            severity=alert.severity,
            category="suspicious_activity",
            alert_id=alert.id,
            system_id=system.id,
            link_url=f"/systems/{system.id}",
            metadata={"rule_code": alert.rule_code, "system_name": system.name},
        )
    except Exception:
        pass
    return {"id": str(alert.id), "deduplicated": False, "status": alert.status}


@router.get("/reports")
def list_reports(
    engagement_id: uuid.UUID | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = select(AuditReport)
    if engagement_id:
        assert_engagement_access(db, user, engagement_id)
        stmt = stmt.where(AuditReport.engagement_id == engagement_id)
    elif not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        stmt = stmt.where(AuditReport.engagement_id.in_(eng_ids))
    rows = db.scalars(stmt.order_by(AuditReport.created_at.desc()).limit(limit)).all()
    if not rows:
        return []
    rep_ids = [r.id for r in rows]
    vers = db.scalars(
        select(ReportVersion)
        .where(ReportVersion.report_id.in_(rep_ids))
        .order_by(ReportVersion.version_number.desc())
    ).all()
    latest_by_rep: dict[uuid.UUID, ReportVersion] = {}
    for v in vers:
        if v.report_id not in latest_by_rep:
            latest_by_rep[v.report_id] = v
    return [
        {
            "id": str(r.id),
            "client_id": str(r.client_id),
            "engagement_id": str(r.engagement_id),
            "report_type": r.report_type,
            "title": r.title,
            "created_at": r.created_at.isoformat(),
            "latest_version": {
                "id": str(latest_by_rep[r.id].id),
                "version_number": latest_by_rep[r.id].version_number,
                "status": latest_by_rep[r.id].status,
                "approved_at": latest_by_rep[r.id].approved_at.isoformat() if latest_by_rep[r.id].approved_at else None,
            }
            if r.id in latest_by_rep
            else None,
        }
        for r in rows
    ]


@router.post("/reports", status_code=status.HTTP_201_CREATED)
def create_report(
    payload: ReportCreateRequest,
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    eng = assert_engagement_access(db, user, payload.engagement_id)
    rep = AuditReport(
        client_id=eng.client_id,
        engagement_id=eng.id,
        report_type=payload.report_type,
        title=payload.title,
        created_by_id=user.id,
    )
    db.add(rep)
    db.flush()
    ver = ReportVersion(report_id=rep.id, version_number=1, status="draft", content=payload.content)
    db.add(ver)
    db.commit()
    return {"report_id": str(rep.id), "version_id": str(ver.id), "version_number": 1, "status": "draft"}


@router.post("/reports/{report_id}/versions/{version_id}/approve")
def approve_report_version(
    report_id: uuid.UUID,
    version_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("findings.close")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    rep = db.get(AuditReport, report_id)
    ver = db.get(ReportVersion, version_id)
    if not rep or not ver or ver.report_id != rep.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report version not found")
    assert_engagement_access(db, user, rep.engagement_id)
    ver.status = "approved"
    ver.approved_by_id = user.id
    ver.approved_at = datetime.now(timezone.utc)
    db.commit()
    return {"report_id": str(rep.id), "version_id": str(ver.id), "version_number": ver.version_number, "status": ver.status}


@router.post("/reports/{report_id}/versions", status_code=status.HTTP_201_CREATED)
def add_report_version(
    report_id: uuid.UUID,
    content: dict[str, Any],
    user: InternalUser = Depends(require_permission("findings.create")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    rep = db.get(AuditReport, report_id)
    if not rep:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found")
    assert_engagement_access(db, user, rep.engagement_id)
    max_v = db.scalar(select(func.max(ReportVersion.version_number)).where(ReportVersion.report_id == rep.id)) or 0
    ver = ReportVersion(report_id=rep.id, version_number=max_v + 1, status="draft", content=content)
    db.add(ver)
    db.commit()
    return {"report_id": str(rep.id), "version_id": str(ver.id), "version_number": ver.version_number, "status": ver.status}
