"""Add domain CHECK constraints for data integrity."""
from __future__ import annotations

from alembic import op

revision = "0012_schema_check_constraints"
down_revision = "0011_pg_routines_indexes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_check_constraint(
        "ck_audit_engagements_retention_positive",
        "audit_engagements",
        "retention_days > 0",
    )
    op.create_check_constraint(
        "ck_retention_policies_days_min",
        "retention_policies",
        "event_retention_days >= 30 AND evidence_retention_days >= 30",
    )
    op.create_check_constraint(
        "ck_audit_events_sequence_positive",
        "audit_events",
        "sequence_no >= 1",
    )
    op.create_check_constraint(
        "ck_anomaly_detections_score_range",
        "anomaly_detections",
        "score >= 0.0 AND score <= 1.0",
    )
    op.create_check_constraint(
        "ck_audit_findings_severity_valid",
        "audit_findings",
        "severity IN ('critical', 'high', 'medium', 'low', 'informational')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_audit_findings_severity_valid", "audit_findings", type_="check")
    op.drop_constraint("ck_anomaly_detections_score_range", "anomaly_detections", type_="check")
    op.drop_constraint("ck_audit_events_sequence_positive", "audit_events", type_="check")
    op.drop_constraint("ck_retention_policies_days_min", "retention_policies", type_="check")
    op.drop_constraint("ck_audit_engagements_retention_positive", "audit_engagements", type_="check")
