"""Stage 4 universal audit events, checkpoints, coverage, and signed integrity checkpoints"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0004_stage4_universal_events"
down_revision = "0003_stage3_org_systems"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "audit_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("client_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("clients.id", ondelete="CASCADE"), nullable=False),
        sa.Column("engagement_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("audit_engagements.id", ondelete="CASCADE"), nullable=False),
        sa.Column("system_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("connector_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connectors.id", ondelete="SET NULL"), nullable=True),
        sa.Column("event_type", sa.String(120), nullable=False),
        sa.Column("event_category", sa.String(64), nullable=False),
        sa.Column("event_source", sa.String(120), nullable=False),
        sa.Column("actor_id", sa.String(255), nullable=True),
        sa.Column("actor_name", sa.String(255), nullable=True),
        sa.Column("actor_type", sa.String(64), nullable=False, server_default="unknown"),
        sa.Column("source_ip", sa.String(64), nullable=True),
        sa.Column("session_id", sa.String(128), nullable=True),
        sa.Column("component_type", sa.String(120), nullable=True),
        sa.Column("component_name", sa.String(255), nullable=True),
        sa.Column("module", sa.String(120), nullable=True),
        sa.Column("record_id", sa.String(255), nullable=True),
        sa.Column("field_name", sa.String(255), nullable=True),
        sa.Column("property_name", sa.String(255), nullable=True),
        sa.Column("old_value", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("new_value", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("source_method", sa.String(120), nullable=True),
        sa.Column("detection_method", sa.String(120), nullable=False, server_default="connector_ingest"),
        sa.Column("change_operation_id", sa.String(128), nullable=True),
        sa.Column("correlation_id", sa.String(128), nullable=True),
        sa.Column("correlation_confidence", sa.String(32), nullable=False, server_default="confirmed"),
        sa.Column("source_event_id", sa.String(255), nullable=True),
        sa.Column("event_fingerprint", sa.String(64), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("observed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("event_status", sa.String(32), nullable=False, server_default="recorded"),
        sa.Column("metadata", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("sequence_no", sa.BigInteger(), nullable=False),
        sa.Column("previous_integrity_hash", sa.String(64), nullable=False),
        sa.Column("integrity_hash", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("system_id", "event_fingerprint", name="uq_system_event_fingerprint"),
    )
    for idx, col in (
        ("ix_audit_events_client_id", "client_id"),
        ("ix_audit_events_engagement_id", "engagement_id"),
        ("ix_audit_events_system_id", "system_id"),
        ("ix_audit_events_connector_id", "connector_id"),
        ("ix_audit_events_event_category", "event_category"),
        ("ix_audit_events_actor_id", "actor_id"),
        ("ix_audit_events_component_name", "component_name"),
        ("ix_audit_events_change_operation_id", "change_operation_id"),
        ("ix_audit_events_correlation_id", "correlation_id"),
        ("ix_audit_events_occurred_at", "occurred_at"),
        ("ix_audit_events_observed_at", "observed_at"),
    ):
        op.create_index(idx, "audit_events", [col])

    op.create_table(
        "collection_checkpoints",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("system_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("connector_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connectors.id", ondelete="CASCADE"), nullable=True),
        sa.Column("checkpoint_type", sa.String(64), nullable=False),
        sa.Column("cursor_value", sa.String(512), nullable=True),
        sa.Column("source_timestamp", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sequence_no", sa.BigInteger(), nullable=True),
        sa.Column("binlog_file", sa.String(255), nullable=True),
        sa.Column("binlog_pos", sa.BigInteger(), nullable=True),
        sa.Column("gtid", sa.String(255), nullable=True),
        sa.Column("details", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("system_id", "connector_id", "checkpoint_type", name="uq_collection_checkpoint"),
    )
    op.create_index("ix_collection_checkpoints_system_id", "collection_checkpoints", ["system_id"])

    op.create_table(
        "collection_errors",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("system_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("connector_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connectors.id", ondelete="SET NULL"), nullable=True),
        sa.Column("error_code", sa.String(64), nullable=False),
        sa.Column("error_message", sa.Text(), nullable=False),
        sa.Column("recoverable", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_collection_errors_system_id", "collection_errors", ["system_id"])

    op.create_table(
        "monitoring_coverage",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("client_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("clients.id", ondelete="CASCADE"), nullable=False),
        sa.Column("engagement_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("audit_engagements.id", ondelete="CASCADE"), nullable=False),
        sa.Column("system_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("capability_key", sa.String(120), nullable=False),
        sa.Column("state", sa.String(32), nullable=False, server_default="configured"),
        sa.Column("supported", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("authorized", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("configured", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("verified", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("last_success_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("gap_reason", sa.Text(), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("system_id", "capability_key", name="uq_system_capability_coverage"),
    )
    op.create_index("ix_monitoring_coverage_system_id", "monitoring_coverage", ["system_id"])

    op.create_table(
        "signed_integrity_checkpoints",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("system_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("sequence_no", sa.BigInteger(), nullable=False),
        sa.Column("head_hash", sa.String(64), nullable=False),
        sa.Column("signature", sa.String(128), nullable=False),
        sa.Column("signing_key_id", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_signed_integrity_checkpoints_system_id", "signed_integrity_checkpoints", ["system_id"])


def downgrade() -> None:
    op.drop_table("signed_integrity_checkpoints")
    op.drop_table("monitoring_coverage")
    op.drop_table("collection_errors")
    op.drop_table("collection_checkpoints")
    op.drop_table("audit_events")
