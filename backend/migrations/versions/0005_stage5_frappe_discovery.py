"""Stage 5 Frappe/ERPNext discovery jobs and discovered objects"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0005_stage5_frappe_discovery"
down_revision = "0004_stage4_universal_events"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "discovery_jobs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("system_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("connector_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connectors.id", ondelete="SET NULL"), nullable=True),
        sa.Column("status", sa.String(32), nullable=False, server_default="completed"),
        sa.Column("completeness", sa.String(32), nullable=False, server_default="complete"),
        sa.Column("object_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("limitations", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_discovery_jobs_system_id", "discovery_jobs", ["system_id"])

    op.create_table(
        "discovered_objects",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("job_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("discovery_jobs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("system_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("connected_systems.id", ondelete="CASCADE"), nullable=False),
        sa.Column("object_type", sa.String(64), nullable=False),
        sa.Column("object_key", sa.String(255), nullable=False),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("parent_key", sa.String(255), nullable=True),
        sa.Column("properties", postgresql.JSONB(astext_type=sa.Text()), nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("source_modified_at", sa.String(64), nullable=True),
        sa.Column("discovered_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_discovered_objects_job_id", "discovered_objects", ["job_id"])
    op.create_index("ix_discovered_objects_system_id", "discovered_objects", ["system_id"])
    op.create_index("ix_discovered_objects_object_type", "discovered_objects", ["object_type"])
    op.create_index("ix_discovered_objects_object_key", "discovered_objects", ["object_key"])


def downgrade() -> None:
    op.drop_table("discovered_objects")
    op.drop_table("discovery_jobs")
