from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.session import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ConfigurationSnapshot(Base):
    __tablename__ = "configuration_snapshots"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    client_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("clients.id", ondelete="CASCADE"), nullable=False, index=True)
    engagement_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("audit_engagements.id", ondelete="CASCADE"), nullable=False, index=True)
    system_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False, index=True)
    snapshot_type: Mapped[str] = mapped_column(String(32), nullable=False, default="manual")
    completeness: Mapped[str] = mapped_column(String(32), nullable=False, default="complete")
    included_categories: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    failed_categories: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    component_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    property_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    source_version: Mapped[str | None] = mapped_column(String(64), nullable=True)
    integrity_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow, index=True)

    items: Mapped[list[ConfigurationSnapshotItem]] = relationship(back_populates="snapshot", cascade="all, delete-orphan")


class ConfigurationSnapshotItem(Base):
    __tablename__ = "configuration_snapshot_items"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    snapshot_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("configuration_snapshots.id", ondelete="CASCADE"), nullable=False, index=True)
    component_key: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    component_type: Mapped[str] = mapped_column(String(64), nullable=False)
    component_name: Mapped[str] = mapped_column(String(255), nullable=False)
    parent_component: Mapped[str | None] = mapped_column(String(255), nullable=True)
    properties: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    metadata_schema_version: Mapped[str] = mapped_column(String(32), nullable=False, default="1.0")
    source_modified_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    discovered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)

    snapshot: Mapped[ConfigurationSnapshot] = relationship(back_populates="items")


class ConfigurationComparison(Base):
    __tablename__ = "configuration_comparisons"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    system_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False, index=True)
    from_snapshot_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("configuration_snapshots.id", ondelete="CASCADE"), nullable=False)
    to_snapshot_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("configuration_snapshots.id", ondelete="CASCADE"), nullable=False)
    change_operation_id: Mapped[str] = mapped_column(String(128), nullable=False)
    diff_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)

    diffs: Mapped[list[ConfigurationDiff]] = relationship(back_populates="comparison", cascade="all, delete-orphan")


class ConfigurationDiff(Base):
    __tablename__ = "configuration_diffs"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    comparison_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("configuration_comparisons.id", ondelete="CASCADE"), nullable=False, index=True)
    component_key: Mapped[str] = mapped_column(String(255), nullable=False)
    component_type: Mapped[str] = mapped_column(String(64), nullable=False)
    component_name: Mapped[str] = mapped_column(String(255), nullable=False)
    diff_type: Mapped[str] = mapped_column(String(32), nullable=False)
    property_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    old_value: Mapped[dict | list | str | int | float | bool | None] = mapped_column(JSONB, nullable=True)
    new_value: Mapped[dict | list | str | int | float | bool | None] = mapped_column(JSONB, nullable=True)
    attribution_status: Mapped[str] = mapped_column(String(32), nullable=False, default="unknown")
    actor_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    occurred_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    comparison: Mapped[ConfigurationComparison] = relationship(back_populates="diffs")
