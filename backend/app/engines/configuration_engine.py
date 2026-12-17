from __future__ import annotations

import hashlib
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.engines.event_engine import canonical_json, ingest_events, redact_value
from app.models.configuration import (
    ConfigurationComparison,
    ConfigurationDiff,
    ConfigurationSnapshot,
    ConfigurationSnapshotItem,
)
from app.models.organization import ConnectedSystem
from app.schemas.events import EventIngestItem, PropertyChangeInput


def create_snapshot(
    db: Session,
    *,
    system: ConnectedSystem,
    snapshot_type: str,
    completeness: str,
    included_categories: list[str],
    failed_categories: list[str],
    source_version: str | None,
    components: list[dict[str, Any]],
) -> ConfigurationSnapshot:
    safe_components = redact_value(components)
    prop_count = sum(len(c.get("properties", {})) for c in safe_components)
    digest = hashlib.sha256(canonical_json(safe_components).encode("utf-8")).hexdigest()

    snap = ConfigurationSnapshot(
        client_id=system.client_id,
        engagement_id=system.engagement_id,
        system_id=system.id,
        snapshot_type=snapshot_type,
        completeness=completeness,
        included_categories=included_categories,
        failed_categories=failed_categories,
        component_count=len(safe_components),
        property_count=prop_count,
        source_version=source_version,
        integrity_hash=digest,
    )
    db.add(snap)
    db.flush()

    db.add_all(
        [
            ConfigurationSnapshotItem(
                snapshot_id=snap.id,
                component_key=c["component_key"],
                component_type=c["component_type"],
                component_name=c["component_name"],
                parent_component=c.get("parent_component"),
                properties=c.get("properties", {}),
                source_modified_at=c.get("source_modified_at"),
            )
            for c in safe_components
        ]
    )
    db.commit()
    db.refresh(snap)
    return snap


def compare_snapshots(
    db: Session,
    *,
    system: ConnectedSystem,
    from_snapshot: ConfigurationSnapshot,
    to_snapshot: ConfigurationSnapshot,
    actor_name: str | None = None,
    attribution_status: str = "unknown",
) -> ConfigurationComparison:
    old_items = {
        i.component_key: i
        for i in db.scalars(
            select(ConfigurationSnapshotItem).where(ConfigurationSnapshotItem.snapshot_id == from_snapshot.id)
        ).all()
    }
    new_items = {
        i.component_key: i
        for i in db.scalars(
            select(ConfigurationSnapshotItem).where(ConfigurationSnapshotItem.snapshot_id == to_snapshot.id)
        ).all()
    }

    allow_removals = from_snapshot.completeness == "complete" and to_snapshot.completeness == "complete"
    op_id = f"cmp-{uuid.uuid4()}"

    comp = ConfigurationComparison(
        system_id=system.id,
        from_snapshot_id=from_snapshot.id,
        to_snapshot_id=to_snapshot.id,
        change_operation_id=op_id,
        diff_count=0,
    )
    db.add(comp)
    db.flush()

    diffs: list[ConfigurationDiff] = []
    event_items: list[EventIngestItem] = []

    for key in sorted(old_items.keys() | new_items.keys()):
        old_i = old_items.get(key)
        new_i = new_items.get(key)

        if old_i is None and new_i is not None:
            diffs.append(
                ConfigurationDiff(
                    comparison_id=comp.id,
                    component_key=key,
                    component_type=new_i.component_type,
                    component_name=new_i.component_name,
                    diff_type="added_component",
                    property_name=None,
                    old_value=None,
                    new_value=new_i.properties,
                    attribution_status=attribution_status,
                    actor_name=actor_name,
                )
            )
            event_items.append(
                EventIngestItem(
                    event_type="configuration.component.added",
                    event_category="Configuration Change",
                    event_source="configuration_comparison_engine",
                    actor_name=actor_name,
                    actor_type="known" if actor_name else "unknown",
                    component_type=new_i.component_type,
                    component_name=new_i.component_name,
                    detection_method="snapshot_comparison",
                    change_operation_id=op_id,
                    source_event_id=f"{comp.id}:{key}:added",
                    new_value=new_i.properties,
                    metadata={"from_snapshot_id": str(from_snapshot.id), "to_snapshot_id": str(to_snapshot.id)},
                )
            )
        elif new_i is None and old_i is not None:
            if not allow_removals:
                continue
            diffs.append(
                ConfigurationDiff(
                    comparison_id=comp.id,
                    component_key=key,
                    component_type=old_i.component_type,
                    component_name=old_i.component_name,
                    diff_type="removed_component",
                    property_name=None,
                    old_value=old_i.properties,
                    new_value=None,
                    attribution_status=attribution_status,
                    actor_name=actor_name,
                )
            )
            event_items.append(
                EventIngestItem(
                    event_type="configuration.component.removed",
                    event_category="Configuration Change",
                    event_source="configuration_comparison_engine",
                    actor_name=actor_name,
                    actor_type="known" if actor_name else "unknown",
                    component_type=old_i.component_type,
                    component_name=old_i.component_name,
                    detection_method="snapshot_comparison",
                    change_operation_id=op_id,
                    source_event_id=f"{comp.id}:{key}:removed",
                    old_value=old_i.properties,
                    metadata={"from_snapshot_id": str(from_snapshot.id), "to_snapshot_id": str(to_snapshot.id)},
                )
            )
        elif old_i is not None and new_i is not None:
            old_props = old_i.properties or {}
            new_props = new_i.properties or {}
            prop_changes: list[PropertyChangeInput] = []
            for p_name in sorted(old_props.keys() | new_props.keys()):
                in_old = p_name in old_props
                in_new = p_name in new_props
                if not in_old and in_new:
                    d_type = "added_property"
                elif in_old and not in_new:
                    if not allow_removals:
                        continue
                    d_type = "removed_property"
                elif old_props[p_name] != new_props[p_name]:
                    d_type = "modified_property"
                else:
                    continue

                old_v = old_props.get(p_name)
                new_v = new_props.get(p_name)
                diffs.append(
                    ConfigurationDiff(
                        comparison_id=comp.id,
                        component_key=key,
                        component_type=new_i.component_type,
                        component_name=new_i.component_name,
                        diff_type=d_type,
                        property_name=p_name,
                        old_value=old_v,
                        new_value=new_v,
                        attribution_status=attribution_status,
                        actor_name=actor_name,
                    )
                )
                prop_changes.append(PropertyChangeInput(property_name=p_name, old_value=old_v, new_value=new_v))

            if prop_changes:
                event_items.append(
                    EventIngestItem(
                        event_type="configuration.property.changed",
                        event_category="Configuration Change",
                        event_source="configuration_comparison_engine",
                        actor_name=actor_name,
                        actor_type="known" if actor_name else "unknown",
                        component_type=new_i.component_type,
                        component_name=new_i.component_name,
                        detection_method="snapshot_comparison",
                        change_operation_id=op_id,
                        source_event_id=f"{comp.id}:{key}:props",
                        property_changes=prop_changes,
                        metadata={
                            "from_snapshot_id": str(from_snapshot.id),
                            "to_snapshot_id": str(to_snapshot.id),
                            "attribution_status": attribution_status,
                        },
                    )
                )

    if diffs:
        db.add_all(diffs)
    comp.diff_count = len(diffs)
    db.commit()
    db.refresh(comp)

    if event_items:
        ingest_events(db, system=system, connector_id=None, items=event_items)

    return comp
