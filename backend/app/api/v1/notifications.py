from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime, timezone
from typing import Any

import jwt
import redis.asyncio as aioredis
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.config.settings import get_settings
from app.core.security import decode_access_token
from app.database.session import SessionLocal, get_db
from app.models.audit_management import Alert, Notification
from app.models.identity import InternalUser
from app.permissions.dependencies import get_current_user, require_permission
from app.permissions.isolation import get_assigned_engagement_ids, is_global_org_role
from app.services.realtime_alerts import _serialize_notification, user_channel

router = APIRouter(prefix="/api/v1", tags=["notifications-alerts"])


class AlertStatusUpdateRequest(BaseModel):
    status: str = Field(pattern="^(open|acknowledged|resolved)$")


def _authenticate_stream_user(token: str | None, request: Request, db: Session) -> InternalUser:
    raw_token = token
    if not raw_token:
        auth_header = request.headers.get("authorization", "")
        if auth_header.lower().startswith("bearer "):
            raw_token = auth_header[7:].strip()
    if not raw_token:
        raw_token = request.cookies.get("veridox_access_token")
    if not raw_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    try:
        payload = decode_access_token(raw_token)
        user_id = uuid.UUID(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")

    user = db.get(InternalUser, user_id)
    if not user or user.status != "active":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User inactive or not found")
    return user


@router.get("/notifications")
def list_notifications(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=200),
    user: InternalUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    stmt = select(Notification).where(Notification.user_id == user.id)
    if unread_only:
        stmt = stmt.where(Notification.is_read.is_(False))
    rows = db.scalars(stmt.order_by(Notification.created_at.desc()).limit(limit)).all()
    unread_count = (
        db.scalar(
            select(func.count(Notification.id)).where(
                Notification.user_id == user.id,
                Notification.is_read.is_(False),
            )
        )
        or 0
    )
    return {
        "items": [_serialize_notification(n) for n in rows],
        "unread_count": int(unread_count),
    }


@router.patch("/notifications/{notification_id}/read")
def mark_notification_read(
    notification_id: uuid.UUID,
    user: InternalUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    notif = db.scalar(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.user_id == user.id,
        )
    )
    if not notif:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
    if not notif.is_read:
        notif.is_read = True
        notif.read_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(notif)
    return _serialize_notification(notif)


@router.post("/notifications/read-all")
def mark_all_notifications_read(
    user: InternalUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    now = datetime.now(timezone.utc)
    res = db.execute(
        update(Notification)
        .where(Notification.user_id == user.id, Notification.is_read.is_(False))
        .values(is_read=True, read_at=now)
    )
    db.commit()
    return {"marked_read": int(res.rowcount or 0)}


@router.get("/notifications/stream")
async def stream_notifications(
    request: Request,
    token: str | None = Query(default=None),
    since: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    user = _authenticate_stream_user(token, request, db)
    user_id = user.id

    # Catch-up replay for any notifications created after `since` (zero-loss on reconnect)
    query_started_at = datetime.now(timezone.utc)
    catchup_items: list[dict[str, Any]] = []
    if since:
        try:
            since_dt = datetime.fromisoformat(since.replace("Z", "+00:00"))
            missed = db.scalars(
                select(Notification)
                .where(Notification.user_id == user_id, Notification.created_at > since_dt)
                .order_by(Notification.created_at.asc())
                .limit(50)
            ).all()
            catchup_items = [_serialize_notification(n) for n in missed]
        except ValueError:
            pass

    async def event_generator():
        yield f"event: connected\ndata: {json.dumps({'user_id': str(user_id), 'ts': datetime.now(timezone.utc).isoformat()})}\n\n"
        for item in catchup_items:
            yield f"id: {item['id']}\nevent: notification.created\ndata: {json.dumps(item)}\n\n"

        redis_client: aioredis.Redis | None = None
        pubsub = None
        try:
            redis_client = aioredis.from_url(get_settings().redis_url, decode_responses=True)
            pubsub = redis_client.pubsub()
            await pubsub.subscribe(user_channel(user_id))
            last_heartbeat = asyncio.get_running_loop().time()

            while True:
                if await request.is_disconnected():
                    break
                msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if msg and msg.get("type") == "message":
                    try:
                        parsed = json.loads(msg["data"])
                        ev_name = parsed.get("event", "notification.created")
                        ev_data = parsed.get("data", {})
                        ev_id = ev_data.get("id", "")
                        id_line = f"id: {ev_id}\n" if ev_id else ""
                        yield f"{id_line}event: {ev_name}\ndata: {json.dumps(ev_data)}\n\n"
                    except Exception:
                        pass
                now_t = asyncio.get_running_loop().time()
                if now_t - last_heartbeat >= 15.0:
                    last_heartbeat = now_t
                    yield ": keepalive\n\n"
        except asyncio.CancelledError:
            pass
        except Exception:
            # Fallback polling loop if Redis is unavailable (anchored to query_started_at for zero-loss)
            last_seen = query_started_at
            if catchup_items:
                try:
                    last_seen = max(
                        last_seen,
                        datetime.fromisoformat(catchup_items[-1]["created_at"].replace("Z", "+00:00")),
                    )
                except ValueError:
                    pass
            while True:
                if await request.is_disconnected():
                    break
                await asyncio.sleep(2.0)
                with SessionLocal() as poll_db:
                    fresh = poll_db.scalars(
                        select(Notification)
                        .where(Notification.user_id == user_id, Notification.created_at > last_seen)
                        .order_by(Notification.created_at.asc())
                        .limit(20)
                    ).all()
                    for n in fresh:
                        last_seen = max(last_seen, n.created_at)
                        payload = _serialize_notification(n)
                        yield f"id: {payload['id']}\nevent: notification.created\ndata: {json.dumps(payload)}\n\n"
                yield ": keepalive\n\n"
        finally:
            if pubsub is not None:
                try:
                    await pubsub.unsubscribe(user_channel(user_id))
                    await pubsub.close()
                except Exception:
                    pass
            if redis_client is not None:
                try:
                    await redis_client.aclose()
                except Exception:
                    pass

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/alerts")
def list_alerts(
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=100, ge=1, le=500),
    user: InternalUser = Depends(require_permission("findings.read")),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = select(Alert)
    if not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if not eng_ids:
            return []
        stmt = stmt.where(Alert.engagement_id.in_(eng_ids))
    if status_filter:
        stmt = stmt.where(Alert.status == status_filter)
    rows = db.scalars(stmt.order_by(Alert.created_at.desc()).limit(limit)).all()
    return [
        {
            "id": str(a.id),
            "client_id": str(a.client_id),
            "engagement_id": str(a.engagement_id),
            "system_id": str(a.system_id),
            "rule_code": a.rule_code,
            "severity": a.severity,
            "title": a.title,
            "status": a.status,
            "related_event_ids": a.related_event_ids,
            "acknowledged_by_id": str(a.acknowledged_by_id) if a.acknowledged_by_id else None,
            "acknowledged_at": a.acknowledged_at.isoformat() if a.acknowledged_at else None,
            "created_at": a.created_at.isoformat(),
        }
        for a in rows
    ]


@router.patch("/alerts/{alert_id}")
def update_alert_status(
    alert_id: uuid.UUID,
    payload: AlertStatusUpdateRequest,
    user: InternalUser = Depends(require_permission("findings.update")),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    alert = db.get(Alert, alert_id)
    if not alert:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Alert not found")
    if not is_global_org_role(db, user):
        eng_ids = get_assigned_engagement_ids(db, user.id)
        if alert.engagement_id not in eng_ids:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not assigned to this engagement")
    alert.status = payload.status
    if payload.status in ("acknowledged", "resolved"):
        alert.acknowledged_by_id = user.id
        alert.acknowledged_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(alert)
    return {
        "id": str(alert.id),
        "status": alert.status,
        "acknowledged_by_id": str(alert.acknowledged_by_id) if alert.acknowledged_by_id else None,
        "acknowledged_at": alert.acknowledged_at.isoformat() if alert.acknowledged_at else None,
    }
