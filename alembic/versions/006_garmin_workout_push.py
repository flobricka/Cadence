"""Garmin Workout Push connection + session push tracking columns.

Revision ID: 006_garmin_workout_push
Revises: 005_mcp_tokens
Create Date: 2026-12-24
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "006_garmin_workout_push"
down_revision: str | None = "005_mcp_tokens"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "garmin_push_connections",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="disconnected"),
        sa.Column("source", sa.String(length=32), nullable=True),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=True),
        sa.Column("mfa_ticket", sa.String(length=64), nullable=True),
        sa.Column("detail", sa.Text(), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_garmin_push_connections_mfa_ticket",
        "garmin_push_connections",
        ["mfa_ticket"],
        unique=True,
    )

    op.add_column(
        "training_plan_sessions",
        sa.Column("garmin_workout_id", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "training_plan_sessions",
        sa.Column("garmin_scheduled_date", sa.Date(), nullable=True),
    )
    op.add_column(
        "training_plan_sessions",
        sa.Column("garmin_pushed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "training_plan_sessions",
        sa.Column("garmin_push_error", sa.Text(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("training_plan_sessions", "garmin_push_error")
    op.drop_column("training_plan_sessions", "garmin_pushed_at")
    op.drop_column("training_plan_sessions", "garmin_scheduled_date")
    op.drop_column("training_plan_sessions", "garmin_workout_id")
    op.drop_index("ix_garmin_push_connections_mfa_ticket", table_name="garmin_push_connections")
    op.drop_table("garmin_push_connections")
