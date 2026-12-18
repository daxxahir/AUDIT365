from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import redis
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config.settings import get_settings
from app.models.audit_management import Alert, Notification
from app.models.events import AuditEvent
from app.models.identity import AuditAccessLog, InternalUser, Role, UserRole
from app.models.organization import ConnectedSystem, EngagementAssignment

logger = logging.getLogger("veridox.realtime_alerts")

_sync_redis: redis.Redis | None = None


def user_channel(user_id: uuid.UUID | str) -> str:
    return f"veridox:user:{user_id}:events"


def _get_sync_redis() -> redis.Redis | None:
    global _sync_redis
    if _sync_redis is not None:
        return _sync_redis
    try:
        client = redis.Redis.from_url(
            get_settings().redis_url,
            decode_responses=True,
            socket_connect_timeout=1.0,
            socket_timeout=1.0,
        )
        _sync_redis = client
        return client
    except Exception:
        return None


def publish_user_event(user_id: uuid.UUID | str, event_type: str, payload: dict[str, Any]) -> None:
    """Best-effort real-time publish to a user's Redis Pub/Sub channel."""
    client = _get_sync_redis()
    if client is None:
        return
    envelope = json.dumps({"event": event_type, "data": payload}, default=str)
    try:
        client.publish(user_channel(user_id), envelope)
    except Exception as exc:
        logger.debug("Redis publish skipped for user %s: %s", user_id, exc)


def publish_rbac_refresh(user_ids: list[uuid.UUID], reason: str = "role_updated") -> None:
    """Notify active user sessions to immediately refresh their RBAC profile."""
    seen: set[uuid.UUID] = set()
    for uid in user_ids:
        if uid in seen:
            continue
        seen.add(uid)
        publish_user_event(
            uid,
            "rbac.updated",
            {"reason": reason, "timestamp": datetime.now(timezone.utc).isoformat()},
        )


def _serialize_notification(n: Notification) -> dict[str, Any]:
    return {
        "id": str(n.id),
        "user_id": str(n.user_id),
        "alert_id": str(n.alert_id) if n.alert_id else None,
        "system_id": str(n.system_id) if n.system_id else None,
        "category": n.category,
        "severity": n.severity,
        "title": n.title,
        "message": n.message,
        "link_url": n.link_url,
        "metadata": n.metadata_json or {},
        "is_read": n.is_read,
        "read_at": n.read_at.isoformat() if n.read_at else None,
        "created_at": n.created_at.isoformat(),
    }


def resolve_alert_recipients(db: Session, engagement_id: uuid.UUID | None = None) -> list[uuid.UUID]:
    """Return active user IDs who should receive security/alert notifications."""
    global_roles = ("Super Admin", "Security Admin", "Audit Manager")
    global_ids = db.scalars(
        select(InternalUser.id)
        .join(UserRole, UserRole.user_id == InternalUser.id)
        .join(Role, Role.id == UserRole.role_id)
        .where(InternalUser.status == "active", Role.name.in_(global_roles))
    ).all()
    recipients: set[uuid.UUID] = set(global_ids)

    if engagement_id is not None:
        assigned_ids = db.scalars(
            select(EngagementAssignment.user_id)
            .join(InternalUser, InternalUser.id == EngagementAssignment.user_id)
            .where(
                EngagementAssignment.engagement_id == engagement_id,
                InternalUser.status == "active",
            )
        ).all()
        recipients.update(assigned_ids)

    return list(recipients)


def notify_users(
    db: Session,
    *,
    user_ids: list[uuid.UUID],
    title: str,
    message: str,
    severity: str = "high",
    category: str = "suspicious_activity",
    alert_id: uuid.UUID | None = None,
    system_id: uuid.UUID | None = None,
    link_url: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> list[Notification]:
    """Durably persist notifications in PostgreSQL, then publish over Redis Pub/Sub."""
    if not user_ids:
        return []

    unique_ids = list(dict.fromkeys(user_ids))
    now = datetime.now(timezone.utc)
    created: list[Notification] = []
    for uid in unique_ids:
        notif = Notification(
            user_id=uid,
            alert_id=alert_id,
            system_id=system_id,
            category=category,
            severity=severity,
            title=title,
            message=message,
            link_url=link_url,
            metadata_json=metadata or {},
            is_read=False,
            created_at=now,
        )
        db.add(notif)
        created.append(notif)

    db.commit()
    for n in created:
        db.refresh(n)
        publish_user_event(n.user_id, "notification.created", _serialize_notification(n))
    return created


def create_alert_and_notify(
    db: Session,
    *,
    system: ConnectedSystem,
    rule_code: str,
    severity: str,
    title: str,
    message: str,
    dedup_key: str,
    related_event_ids: list[str] | None = None,
    metadata: dict[str, Any] | None = None,
) -> tuple[Alert, bool]:
    """Create a deduplicated Alert and fan out durable real-time Notifications."""
    existing = db.scalar(
        select(Alert).where(
            Alert.system_id == system.id,
            Alert.dedup_key == dedup_key,
            Alert.status == "open",
        )
    )
    if existing:
        return existing, True

    alert = Alert(
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        system_id=system.id,
        rule_code=rule_code,
        severity=severity,
        title=title,
        dedup_key=dedup_key,
        related_event_ids=related_event_ids or [],
    )
    db.add(alert)
    db.flush()

    recipients = resolve_alert_recipients(db, system.engagement_id)
    notify_users(
        db,
        user_ids=recipients,
        title=title,
        message=message,
        severity=severity,
        category="suspicious_activity",
        alert_id=alert.id,
        system_id=system.id,
        link_url=f"/systems/{system.id}",
        metadata={"rule_code": rule_code, "system_name": system.name, **(metadata or {})},
    )
    return alert, False


def evaluate_ingested_events_for_alerts(
    db: Session,
    *,
    system: ConnectedSystem,
    event_ids: list[uuid.UUID],
) -> list[Alert]:
    """Evaluate newly ingested audit events for suspicious patterns."""
    if not event_ids:
        return []

    events = db.scalars(select(AuditEvent).where(AuditEvent.id.in_(event_ids))).all()
    if not events:
        return []

    alerts_created: list[Alert] = []
    failed_logins: list[AuditEvent] = []
    deletions: list[AuditEvent] = []
    priv_changes: list[AuditEvent] = []
    tamper_events: list[AuditEvent] = []

    for ev in events:
        et = (ev.event_type or "").lower()
        cat = (ev.event_category or "").lower()
        meta_str = json.dumps(ev.event_metadata or {}, default=str).lower()

        if ("login" in et or "auth" in et) and (
            "fail" in et or "denied" in et or (
                str((ev.event_metadata or {}).get("status", "")).lower() not in ("success", "ok", "true")
                and ("fail" in meta_str or "denied" in meta_str or "invalid" in meta_str)
            )
        ):
            failed_logins.append(ev)
        if any(k in et for k in ("privilege", "role", "permission", "admin_grant", "user.promote")) or (
            "role" in (ev.property_name or "").lower() or "permission" in (ev.property_name or "").lower()
        ):
            priv_changes.append(ev)
        if "delete" in et or "drop" in et or "truncate" in et or "purge" in et:
            deletions.append(ev)
        if any(k in et for k in ("tamper", "hash_mismatch", "audit_disabled", "log_cleared")) or "tamper" in cat:
            tamper_events.append(ev)

    hour_bucket = datetime.now(timezone.utc).strftime("%Y%m%d%H")

    if len(failed_logins) >= 3:
        ev_ids = [str(e.id) for e in failed_logins[:20]]
        actors = sorted({e.actor_name or e.actor_id or "unknown" for e in failed_logins})
        alert, dedup = create_alert_and_notify(
            db,
            system=system,
            rule_code="SUSP_BRUTE_FORCE_LOGIN",
            severity="high",
            title=f"Multiple failed login attempts on {system.name}",
            message=f"{len(failed_logins)} failed login events detected (actors: {', '.join(actors[:5])}).",
            dedup_key=f"brute-login-{system.id}-{hour_bucket}",
            related_event_ids=ev_ids,
            metadata={"count": len(failed_logins), "actors": actors[:5]},
        )
        if not dedup:
            alerts_created.append(alert)

    for ev in priv_changes[:5]:
        actor = ev.actor_name or ev.actor_id or "unknown"
        alert, dedup = create_alert_and_notify(
            db,
            system=system,
            rule_code="SUSP_PRIVILEGE_CHANGE",
            severity="critical",
            title=f"Privilege or role change detected on {system.name}",
            message=f"Actor '{actor}' triggered '{ev.event_type}' on {ev.component_name or 'system'}.",
            dedup_key=f"priv-{system.id}-{ev.id}",
            related_event_ids=[str(ev.id)],
            metadata={"actor": actor, "event_type": ev.event_type},
        )
        if not dedup:
            alerts_created.append(alert)

    if len(deletions) >= 5:
        ev_ids = [str(e.id) for e in deletions[:20]]
        alert, dedup = create_alert_and_notify(
            db,
            system=system,
            rule_code="SUSP_MASS_DELETION",
            severity="critical",
            title=f"Bulk deletion activity on {system.name}",
            message=f"{len(deletions)} destructive/delete events detected in a single batch.",
            dedup_key=f"mass-del-{system.id}-{hour_bucket}",
            related_event_ids=ev_ids,
            metadata={"count": len(deletions)},
        )
        if not dedup:
            alerts_created.append(alert)

    for ev in tamper_events[:5]:
        alert, dedup = create_alert_and_notify(
            db,
            system=system,
            rule_code="SUSP_INTEGRITY_TAMPER",
            severity="critical",
            title=f"Potential audit integrity tampering on {system.name}",
            message=f"Tamper/audit-disable indicator '{ev.event_type}' reported.",
            dedup_key=f"tamper-{system.id}-{ev.id}",
            related_event_ids=[str(ev.id)],
            metadata={"event_type": ev.event_type},
        )
        if not dedup:
            alerts_created.append(alert)

    return alerts_created


def evaluate_access_log_for_alerts(
    db: Session,
    *,
    action: str,
    status_val: str,
    user_id: uuid.UUID | None,
    actor_email: str | None,
) -> None:
    """Detect suspicious internal portal activity (permission denial spikes, brute-force)."""
    now = datetime.now(timezone.utc)
    if action.startswith("permission.denied:") and user_id is not None:
        window_start = now - timedelta(minutes=5)
        denied_count = db.scalar(
            select(func.count(AuditAccessLog.id)).where(
                AuditAccessLog.user_id == user_id,
                AuditAccessLog.status == "denied",
                AuditAccessLog.action.like("permission.denied:%"),
                AuditAccessLog.created_at >= window_start,
            )
        ) or 0
        if denied_count >= 3:
            admins = resolve_alert_recipients(db)
            notify_users(
                db,
                user_ids=admins,
                title="Repeated unauthorized access attempts",
                message=f"User {actor_email or user_id} hit {denied_count} permission denials in 5 minutes (latest: {action}).",
                severity="high",
                category="suspicious_activity",
                link_url="/admin/users",
                metadata={"user_id": str(user_id), "actor_email": actor_email, "action": action},
            )
    elif action == "auth.login" and status_val == "failure" and actor_email:
        window_start = now - timedelta(minutes=10)
        fail_count = db.scalar(
            select(func.count(AuditAccessLog.id)).where(
                AuditAccessLog.actor_email == actor_email,
                AuditAccessLog.action == "auth.login",
                AuditAccessLog.status == "failure",
                AuditAccessLog.created_at >= window_start,
            )
        ) or 0
        if fail_count >= 3:
            admins = resolve_alert_recipients(db)
            notify_users(
                db,
                user_ids=admins,
                title="Repeated portal login failures",
                message=f"{fail_count} failed sign-in attempts for {actor_email} in the last 10 minutes.",
                severity="high",
                category="suspicious_activity",
                link_url="/admin/users",
                metadata={"actor_email": actor_email, "fail_count": fail_count},
            )
