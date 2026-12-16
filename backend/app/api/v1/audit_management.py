from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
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
from app.permissions.isolation import assert_engagement_access, assert_system_access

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
    return {"id": str(alert.id), "deduplicated": False, "status": alert.status}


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
