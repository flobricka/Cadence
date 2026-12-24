"""Saved goals and interface settings; Garmin calendar entry id per session.

Revision ID: 007_user_settings
Revises: 006_garmin_workout_push
Create Date: 2026-12-24
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "007_user_settings"
down_revision: str | None = "006_garmin_workout_push"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "user_settings",
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("goals", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column("interface", sa.JSON(), nullable=False, server_default="{}"),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.add_column(
        "training_plan_sessions",
        sa.Column("garmin_schedule_id", sa.String(length=64), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("training_plan_sessions", "garmin_schedule_id")
    op.drop_table("user_settings")
