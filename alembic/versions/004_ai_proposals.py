"""Add ai_proposals for review-before-apply coaching.

Revision ID: 004_ai_proposals
Revises: 003_webauthn
Create Date: 2026-12-21
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "004_ai_proposals"
down_revision: str | None = "003_webauthn"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ai_proposals",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "training_plan_id",
            sa.Integer(),
            sa.ForeignKey("training_plans.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="pending"),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column(
            "evidence",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "proposed_changes",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "previous_snapshot",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=True,
        ),
        sa.Column("rejection_note", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("undone_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_ai_proposals_user_id", "ai_proposals", ["user_id"])
    op.create_index("ix_ai_proposals_status", "ai_proposals", ["status"])
    op.create_index("ix_ai_proposals_training_plan_id", "ai_proposals", ["training_plan_id"])
    op.create_index("ix_ai_proposals_created_at", "ai_proposals", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_ai_proposals_created_at", table_name="ai_proposals")
    op.drop_index("ix_ai_proposals_training_plan_id", table_name="ai_proposals")
    op.drop_index("ix_ai_proposals_status", table_name="ai_proposals")
    op.drop_index("ix_ai_proposals_user_id", table_name="ai_proposals")
    op.drop_table("ai_proposals")
