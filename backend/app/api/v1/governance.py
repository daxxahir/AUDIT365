from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.database.session import get_db
from app.models.ai import AnomalyDetection
from app.models.audit_management import EvidenceFile
from app.models.events import AuditEvent, MonitoringCoverage, SignedIntegrityCheckpoint
from app.models.governance import BackupRecord, LegalHold, RetentionPolicy
from app.models.identity import InternalUser
from app.permissions.dependencies import require_permission
from app.permissions.isolation import (
    assert_client_access,
    assert_system_access,
    get_assigned_engagement_ids,
    is_global_org_role,
)

router = APIRouter(prefix="/api/v1", tags=["security-governance"])


class RetentionPolicyRequest(BaseModel):
    client_id: uuid.UUID
    engagement_id: uuid.UUID | None = None
    event_retention_days: int = Field(default=365, ge=30, le=3650)
    evidence_retention_days: int = Field(default=730, ge=30, le=3650)


class LegalHoldRequest(BaseModel):
    client_id: uuid.UUID
    engagement_id: uuid.UUID | None = None
    reason: str = Field(min_length=3)


@router.get("/retention/policies")
def list_retention_policies(
    _: InternalUser = Depends(require_permission("settings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = db.scalars(select(RetentionPolicy).order_by(RetentionPolicy.created_at.desc())).all()
    return [
        {
            "id": str(p.id),
            "client_id": str(p.client_id),
            "engagement_id": str(p.engagement_id) if p.engagement_id else None,
            "event_retention_days": p.event_retention_days,
            "evidence_retention_days": p.evidence_retention_days,
            "created_at": p.created_at.isoformat(),
        }
        for p in rows
    ]


@router.post("/retention/policies", status_code=status.HTTP_201_CREATED)
def set_retention_policy(
    payload: RetentionPolicyRequest,
    user: InternalUser = Depends(require_permission("settings.manage")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    assert_client_access(db, user, payload.client_id)
    pol = RetentionPolicy(**payload.model_dump())
    db.add(pol)
    db.commit()
    db.refresh(pol)
    return {"id": str(pol.id), "event_retention_days": pol.event_retention_days, "evidence_retention_days": pol.evidence_retention_days}


@router.get("/retention/legal-holds")
def list_legal_holds(
    _: InternalUser = Depends(require_permission("settings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = db.scalars(select(LegalHold).order_by(LegalHold.created_at.desc())).all()
    return [
        {
            "id": str(h.id),
            "client_id": str(h.client_id),
            "engagement_id": str(h.engagement_id) if h.engagement_id else None,
            "reason": h.reason,
            "active": h.active,
            "created_at": h.created_at.isoformat(),
        }
        for h in rows
    ]


@router.patch("/retention/legal-holds/{hold_id}/release")
def release_legal_hold(
    hold_id: uuid.UUID,
    _: InternalUser = Depends(require_permission("settings.manage")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    hold = db.get(LegalHold, hold_id)
    if not hold:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Legal hold not found")
    hold.active = False
    db.commit()
    return {"id": str(hold.id), "active": hold.active}


@router.post("/retention/legal-holds", status_code=status.HTTP_201_CREATED)
def create_legal_hold(
    payload: LegalHoldRequest,
    user: InternalUser = Depends(require_permission("settings.manage")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    assert_client_access(db, user, payload.client_id)
    hold = LegalHold(**payload.model_dump(), created_by_id=user.id)
    db.add(hold)
    db.commit()
    db.refresh(hold)
    return {"id": str(hold.id), "active": hold.active}


@router.delete("/retention/evidence/{evidence_id}")
def delete_evidence_with_retention_check(
    evidence_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("settings.manage")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    ev = db.get(EvidenceFile, evidence_id)
    if not ev:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Evidence not found")
    assert_system_access(db, user, ev.system_id)
    if ev.legal_hold:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Evidence is under legal hold")
    active_hold = db.scalar(select(LegalHold).where(LegalHold.client_id == ev.client_id, LegalHold.active.is_(True)))
    if active_hold:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Client/engagement has an active legal hold")
    db.delete(ev)
    db.commit()
    return {"deleted": True}


@router.get("/backup/checkpoints")
def list_backup_checkpoints(
    _: InternalUser = Depends(require_permission("settings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = db.scalars(select(BackupRecord).order_by(BackupRecord.created_at.desc()).limit(50)).all()
    return [
        {
            "id": str(b.id),
            "backup_type": b.backup_type,
            "storage_path": b.storage_path,
            "sha256_hash": b.sha256_hash,
            "size_bytes": b.size_bytes,
            "verified": b.verified,
            "created_at": b.created_at.isoformat(),
        }
        for b in rows
    ]


@router.post("/backup/checkpoints", status_code=status.HTTP_201_CREATED)
def backup_and_verify_checkpoints(
    user: InternalUser = Depends(require_permission("settings.manage")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    cps = db.scalars(select(SignedIntegrityCheckpoint)).all()
    payload = json.dumps(
        [{"id": str(c.id), "system_id": str(c.system_id), "sequence_no": c.sequence_no, "head_hash": c.head_hash, "signature": c.signature} for c in cps],
        sort_keys=True,
    ).encode("utf-8")
    digest = hashlib.sha256(payload).hexdigest()
    backup_dir = Path("backups")
    backup_dir.mkdir(parents=True, exist_ok=True)
    out_file = backup_dir / f"checkpoints_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}.json"
    out_file.write_bytes(payload)
    verified = hashlib.sha256(out_file.read_bytes()).hexdigest() == digest
    rec = BackupRecord(
        backup_type="integrity_checkpoints",
        storage_path=str(out_file),
        sha256_hash=digest,
        size_bytes=len(payload),
        verified=verified,
        verified_at=datetime.now(timezone.utc) if verified else None,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {"id": str(rec.id), "sha256_hash": rec.sha256_hash, "verified": rec.verified, "size_bytes": rec.size_bytes}


@router.get("/security/coverage-summary/{system_id}")
def get_coverage_summary(
    system_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    assert_system_access(db, user, system_id)
    row = db.execute(
        text(
            "SELECT total_capabilities, verified_capabilities, event_count "
            "FROM public.fn_get_system_coverage_summary(:system_id)"
        ),
        {"system_id": system_id},
    ).one()
    total_caps = int(row.total_capabilities)
    verified_count = int(row.verified_capabilities)
    ev_count = int(row.event_count)
    return {
        "system_id": str(system_id),
        "total_capabilities": total_caps,
        "verified_capabilities": verified_count,
        "event_count": ev_count,
        "overall_state": "verified" if total_caps and verified_count == total_caps and ev_count > 0 else "partially_covered" if total_caps else "not_configured",
    }


class AnomalyReviewRequest(BaseModel):
    feedback_status: Literal["unreviewed", "confirmed_suspicious", "false_positive", "resolved"]


def _serialize_anomaly(a: AnomalyDetection) -> dict[str, Any]:
    return {
        "id": str(a.id),
        "system_id": str(a.system_id),
        "rule_code": a.rule_code,
        "score": a.score,
        "risk_level": a.risk_level,
        "explanation": a.explanation,
        "related_event_ids": a.related_event_ids or [],
        "feedback_status": a.feedback_status,
        "created_at": a.created_at.isoformat(),
    }


@router.get("/anomalies")
def list_anomalies(
    system_id: uuid.UUID | None = None,
    include_resolved: bool = False,
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = select(AnomalyDetection)
    if system_id:
        assert_system_access(db, user, system_id)
        stmt = stmt.where(AnomalyDetection.system_id == system_id)
    elif not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        stmt = stmt.where(AnomalyDetection.engagement_id.in_(eng_ids))
    if not include_resolved:
        stmt = stmt.where(AnomalyDetection.feedback_status != "resolved")
    rows = db.scalars(stmt.order_by(AnomalyDetection.created_at.desc())).all()
    return [_serialize_anomaly(r) for r in rows]


@router.patch("/anomalies/{anomaly_id}")
def review_anomaly(
    anomaly_id: uuid.UUID,
    payload: AnomalyReviewRequest,
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    det = db.get(AnomalyDetection, anomaly_id)
    if not det:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Anomaly not found")
    assert_system_access(db, user, det.system_id)
    det.feedback_status = payload.feedback_status
    db.commit()
    db.refresh(det)
    return _serialize_anomaly(det)


@router.post("/anomalies/scan/{system_id}", status_code=status.HTTP_201_CREATED)
def scan_anomalies(
    system_id: uuid.UUID,
    user: InternalUser = Depends(require_permission("audit_events.read")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    system = assert_system_access(db, user, system_id)
    events = db.scalars(select(AuditEvent).where(AuditEvent.system_id == system.id)).all()

    failed_logins = [
        e
        for e in events
        if (
            e.event_type in ("auth.login_failure", "frappe.login")
            or e.event_category == "Authentication and Access"
        )
        and str((e.event_metadata or {}).get("status", "")).lower() not in ("success", "ok", "true")
        and (
            e.event_type == "auth.login_failure"
            or "fail" in str(e.event_metadata or {}).lower()
            or "denied" in str(e.event_metadata or {}).lower()
            or (e.event_type == "frappe.login" and (e.event_metadata or {}).get("status") != "Success")
        )
    ]
    security_events = [
        e for e in events if e.event_category == "Security Events" or e.event_type.startswith("security.")
    ]
    sensitive_changes = [
        e
        for e in events
        if e.event_category in ("Configuration Change", "Database Activity")
        and any(
            kw in f"{e.event_type} {e.component_name or ''} {e.field_name or ''} {e.new_value or ''}".lower()
            for kw in ("delete", "drop", "revoke", "permission", "role", "password", "disable", "secret", "token")
        )
    ]

    findings: list[tuple[str, float, str, str, list[AuditEvent]]] = []
    if len(failed_logins) >= 3:
        findings.append((
            "REPEATED_FAILED_LOGINS",
            min(1.0, 0.25 * len(failed_logins)),
            "high",
            f"Detected {len(failed_logins)} failed login/access events; requires auditor review.",
            failed_logins,
        ))
    if security_events:
        findings.append((
            "SECURITY_EVENTS_DETECTED",
            min(1.0, 0.4 + 0.15 * len(security_events)),
            "high" if len(security_events) >= 2 else "medium",
            f"Detected {len(security_events)} explicit security event(s) requiring review.",
            security_events,
        ))
    if sensitive_changes:
        findings.append((
            "SENSITIVE_CONFIG_OR_DB_CHANGES",
            min(1.0, 0.35 + 0.15 * len(sensitive_changes)),
            "medium",
            f"Detected {len(sensitive_changes)} sensitive configuration/database change(s) (roles, permissions, deletions, or credentials).",
            sensitive_changes,
        ))

    rule_codes = [f[0] for f in findings]
    existing_by_rule: dict[str, AnomalyDetection] = {}
    if rule_codes:
        existing_rows = db.scalars(
            select(AnomalyDetection)
            .where(
                AnomalyDetection.system_id == system.id,
                AnomalyDetection.rule_code.in_(rule_codes),
            )
            .order_by(AnomalyDetection.created_at.desc())
        ).all()
        for row in existing_rows:
            existing_by_rule.setdefault(row.rule_code, row)

    touched: list[AnomalyDetection] = []
    for rule_code, score, risk_level, explanation, matched_events in findings:
        rel_ids = [str(e.id) for e in matched_events]
        existing = existing_by_rule.get(rule_code)
        if existing:
            prev_ids = set(existing.related_event_ids or [])
            has_new_events = not set(rel_ids).issubset(prev_ids)
            if existing.feedback_status in ("resolved", "false_positive") and not has_new_events:
                continue
            existing.score = score
            existing.risk_level = risk_level
            existing.explanation = explanation
            existing.related_event_ids = rel_ids
            if existing.feedback_status == "resolved" and has_new_events:
                existing.feedback_status = "unreviewed"
            touched.append(existing)
        else:
            det = AnomalyDetection(
                client_id=system.client_id,
                engagement_id=system.engagement_id,
                system_id=system.id,
                rule_code=rule_code,
                score=score,
                risk_level=risk_level,
                explanation=explanation,
                related_event_ids=rel_ids,
            )
            db.add(det)
            touched.append(det)

    if touched:
        db.commit()
        for det in touched:
            db.refresh(det)
        try:
            from app.services.realtime_alerts import create_alert_and_notify

            for det in touched:
                create_alert_and_notify(
                    db,
                    system=system,
                    rule_code=det.rule_code,
                    severity=det.risk_level,
                    title=f"{det.rule_code.replace('_', ' ').title()} on {system.name}",
                    message=det.explanation,
                    dedup_key=f"anomaly-{det.id}",
                    related_event_ids=det.related_event_ids or [],
                    metadata={"anomaly_id": str(det.id), "score": det.score},
                )
        except Exception:
            pass
    created = [_serialize_anomaly(det) for det in touched]

    return {"anomalies_detected": len(created), "anomalies": created}
