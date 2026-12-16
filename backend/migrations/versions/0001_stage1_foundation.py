"""Stage 1 foundation baseline"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa

revision = "0001_stage1_foundation"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto;")


def downgrade() -> None:
    pass
