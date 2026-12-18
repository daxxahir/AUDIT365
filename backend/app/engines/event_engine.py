from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.config.settings import get_settings
from app.models.events import AuditEvent, SignedIntegrityCheckpoint
from app.models.organization import ConnectedSystem
from app.schemas.events import EventIngestItem

SENSITIVE_KEYS = {
    "password",
    "secret",
    "token",
    "authorization",
    "api_key",
    "api_secret",
    "access_token",
    "refresh_token",
    "private_key",
    "client_secret",
}


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def redact_value(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: ("[REDACTED]" if k.lower() in SENSITIVE_KEYS else redact_value(v)) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_value(v) for v in value]
    return value


def _is_sensitive_field(field_name: str | None, property_name: str | None) -> bool:
    for candidate in (field_name, property_name):
        if candidate and any(s in candidate.lower() for s in SENSITIVE_KEYS):
            return True
    return False


def ingest_events(
    db: Session,
    *,
    system: ConnectedSystem,
    connector_id: uuid.UUID | None,
    items: list[EventIngestItem],
) -> tuple[int, int, list[uuid.UUID]]:
    """Durably persist normalized, redacted, property-split, hash-chained audit events."""
    if not items:
        return 0, 0, []

    head_row = db.execute(
        text("SELECT head_sequence, head_hash FROM public.fn_get_system_chain_head(:system_id, true)"),
        {"system_id": system.id},
    ).one()
    seq = int(head_row.head_sequence) + 1
    prev_hash = str(head_row.head_hash)

    prepared: list[tuple[EventIngestItem, str | None, str | None, str | None, Any, Any, dict[str, Any], str]] = []
    deterministic_fps: list[str] = []

    for item in items:
        op_id = item.change_operation_id or (str(uuid.uuid4()) if len(item.property_changes) > 1 else None)
        prop_entries = item.property_changes or [
            type(
                "_Single",
                (),
                {
                    "field_name": item.field_name,
                    "property_name": item.property_name,
                    "old_value": item.old_value,
                    "new_value": item.new_value,
                },
            )()
        ]
        safe_meta = redact_value(item.metadata)

        for idx, prop in enumerate(prop_entries):
            f_name = prop.field_name
            p_name = prop.property_name
            if _is_sensitive_field(f_name, p_name):
                old_val = "[REDACTED]" if prop.old_value is not None else None
                new_val = "[REDACTED]" if prop.new_value is not None else None
            else:
                old_val = redact_value(prop.old_value)
                new_val = redact_value(prop.new_value)

            if item.source_event_id:
                fp_input = {
                    "system_id": str(system.id),
                    "source_event_id": item.source_event_id,
                    "property_name": p_name,
                    "field_name": f_name,
                    "idx": idx if len(prop_entries) > 1 else 0,
                }
            else:
                fp_input = {
                    "system_id": str(system.id),
                    "nonce": str(uuid.uuid4()),
                }
            fingerprint = hashlib.sha256(canonical_json(fp_input).encode("utf-8")).hexdigest()
            if item.source_event_id:
                deterministic_fps.append(fingerprint)
            prepared.append((item, op_id, f_name, p_name, old_val, new_val, safe_meta, fingerprint))

    existing_map: dict[str, uuid.UUID] = {}
    if deterministic_fps:
        unique_fps = list(dict.fromkeys(deterministic_fps))
        dup_rows = db.execute(
            text("SELECT event_fingerprint, event_id FROM public.fn_find_existing_event_fingerprints(:system_id, :fps)"),
            {"system_id": system.id, "fps": unique_fps},
        ).all()
        existing_map = {str(r.event_fingerprint): r.event_id for r in dup_rows}

    accepted = 0
    duplicates = 0
    event_ids: list[uuid.UUID] = []
    new_events: list[AuditEvent] = []

    for item, op_id, f_name, p_name, old_val, new_val, safe_meta, fingerprint in prepared:
        existing_id = existing_map.get(fingerprint)
        if existing_id is not None:
            duplicates += 1
            event_ids.append(existing_id)
            continue

        eid = uuid.uuid4()
        observed = datetime.now(timezone.utc)
        hash_payload = {
            "id": str(eid),
            "client_id": str(system.client_id),
            "engagement_id": str(system.engagement_id),
            "system_id": str(system.id),
            "sequence_no": seq,
            "previous_integrity_hash": prev_hash,
            "event_type": item.event_type,
            "event_category": item.event_category,
            "component_name": item.component_name,
            "field_name": f_name,
            "property_name": p_name,
            "old_value": old_val,
            "new_value": new_val,
            "occurred_at": item.occurred_at.isoformat() if item.occurred_at else None,
            "observed_at": observed.isoformat(),
            "metadata": safe_meta,
        }
        integrity_hash = hashlib.sha256(canonical_json(hash_payload).encode("utf-8")).hexdigest()

        ev = AuditEvent(
            id=eid,
            client_id=system.client_id,
            engagement_id=system.engagement_id,
            system_id=system.id,
            connector_id=connector_id,
            event_type=item.event_type,
            event_category=item.event_category,
            event_source=item.event_source,
            actor_id=item.actor_id,
            actor_name=item.actor_name,
            actor_type=item.actor_type,
            source_ip=item.source_ip,
            session_id=item.session_id,
            component_type=item.component_type,
            component_name=item.component_name,
            module=item.module,
            record_id=item.record_id,
            field_name=f_name,
            property_name=p_name,
            old_value=old_val,
            new_value=new_val,
            source_method=item.source_method,
            detection_method=item.detection_method,
            change_operation_id=op_id,
            correlation_id=item.correlation_id,
            correlation_confidence=item.correlation_confidence,
            source_event_id=item.source_event_id,
            event_fingerprint=fingerprint,
            occurred_at=item.occurred_at,
            observed_at=observed,
            event_metadata=safe_meta,
            sequence_no=seq,
            previous_integrity_hash=prev_hash,
            integrity_hash=integrity_hash,
        )
        new_events.append(ev)
        existing_map[fingerprint] = eid
        prev_hash = integrity_hash
        seq += 1
        accepted += 1
        event_ids.append(eid)

    if new_events:
        db.add_all(new_events)
    db.commit()
    if event_ids:
        try:
            from app.services.realtime_alerts import evaluate_ingested_events_for_alerts

            evaluate_ingested_events_for_alerts(db, system=system, event_ids=event_ids)
        except Exception:
            pass
    return accepted, duplicates, event_ids


def verify_system_integrity(db: Session, system_id: uuid.UUID) -> dict[str, Any]:
    rows = db.scalars(
        select(AuditEvent).where(AuditEvent.system_id == system_id).order_by(AuditEvent.sequence_no.asc())
    ).all()
    expected_prev = "0" * 64
    expected_seq = 1
    checked = 0
    for r in rows:
        hash_payload = {
            "id": str(r.id),
            "client_id": str(r.client_id),
            "engagement_id": str(r.engagement_id),
            "system_id": str(r.system_id),
            "sequence_no": r.sequence_no,
            "previous_integrity_hash": r.previous_integrity_hash,
            "event_type": r.event_type,
            "event_category": r.event_category,
            "component_name": r.component_name,
            "field_name": r.field_name,
            "property_name": r.property_name,
            "old_value": r.old_value,
            "new_value": r.new_value,
            "occurred_at": r.occurred_at.isoformat() if r.occurred_at else None,
            "observed_at": r.observed_at.isoformat(),
            "metadata": r.event_metadata,
        }
        digest = hashlib.sha256(canonical_json(hash_payload).encode("utf-8")).hexdigest()
        if r.previous_integrity_hash != expected_prev or r.sequence_no != expected_seq or r.integrity_hash != digest:
            return {
                "valid": False,
                "checked": checked,
                "invalid_event_id": str(r.id),
                "sequence_no": r.sequence_no,
                "system_id": str(system_id),
            }
        expected_prev = r.integrity_hash
        expected_seq += 1
        checked += 1
    return {
        "valid": True,
        "checked": checked,
        "head_sequence": expected_seq - 1,
        "head_hash": expected_prev,
        "system_id": str(system_id),
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }


def create_signed_checkpoint(db: Session, system_id: uuid.UUID) -> SignedIntegrityCheckpoint:
    verification = verify_system_integrity(db, system_id)
    if not verification["valid"]:
        raise ValueError("Cannot sign checkpoint for invalid hash chain")
    settings = get_settings()
    msg = f"{system_id}:{verification['head_sequence']}:{verification['head_hash']}".encode("utf-8")
    sig = hmac.new(settings.jwt_secret_key.encode("utf-8"), msg, hashlib.sha256).hexdigest()
    cp = SignedIntegrityCheckpoint(
        system_id=system_id,
        sequence_no=verification["head_sequence"],
        head_hash=verification["head_hash"],
        signature=sig,
    )
    db.add(cp)
    db.commit()
    db.refresh(cp)
    return cp
