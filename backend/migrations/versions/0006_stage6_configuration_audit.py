"""Stage 6 configuration snapshots, items, comparisons, and property-level diffs"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0006_stage6_configuration_audit"
down_revision = "0005_stage5_frappe_discovery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "configuration_snapshots",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("client_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("clients.id", ondelete="CASCADE"), nullable=False),
        sa.Column("engagement_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("audit_engagements.id", ondelete="CASCADE"), nullable=False),
        sa.Column("system_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("snapshot_type", sa.String(32), nullable=False, server_default="manual"),
        sa.Column("completeness", sa.String(32), nullable=False, server_default="complete"),
        sa.Column("included_categories", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("failed_categories", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("component_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("property_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("source_version", sa.String(64), nullable=True),
        sa.Column("integrity_hash", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_configuration_snapshots_system_id", "configuration_snapshots", ["system_id"])

    op.create_table(
        "configuration_snapshot_items",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("snapshot_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("configuration_snapshots.id", ondelete="CASCADE"), nullable=False),
        sa.Column("component_key", sa.String(255), nullable=False),
        sa.Column("component_type", sa.String(64), nullable=False),
        sa.Column("component_name", sa.String(255), nullable=False),
        sa.Column("parent_component", sa.String(255), nullable=True),
        sa.Column("properties", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("metadata_schema_version", sa.String(32), nullable=False, server_default="1.0"),
        sa.Column("source_modified_at", sa.String(64), nullable=True),
        sa.Column("discovered_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_configuration_snapshot_items_snapshot_id", "configuration_snapshot_items", ["snapshot_id"])

    op.create_table(
        "configuration_comparisons",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("system_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("from_snapshot_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("configuration_snapshots.id", ondelete="CASCADE"), nullable=False),
        sa.Column("to_snapshot_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("configuration_snapshots.id", ondelete="CASCADE"), nullable=False),
        sa.Column("change_operation_id", sa.String(128), nullable=False),
        sa.Column("diff_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_configuration_comparisons_system_id", "configuration_comparisons", ["system_id"])

    op.create_table(
        "configuration_diffs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("comparison_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("configuration_comparisons.id", ondelete="CASCADE"), nullable=False),
        sa.Column("component_key", sa.String(255), nullable=False),
        sa.Column("component_type", sa.String(64), nullable=False),
        sa.Column("component_name", sa.String(255), nullable=False),
        sa.Column("diff_type", sa.String(32), nullable=False),
        sa.Column("property_name", sa.String(255), nullable=True),
        sa.Column("old_value", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("new_value", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("attribution_status", sa.String(32), nullable=False, server_default="unknown"),
        sa.Column("actor_name", sa.String(255), nullable=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_configuration_diffs_comparison_id", "configuration_diffs", ["comparison_id"])


def downgrade() -> None:
    op.drop_table("configuration_diffs")
    op.drop_table("configuration_comparisons")
    op.drop_table("configuration_snapshot_items")
    op.drop_table("configuration_snapshots")
