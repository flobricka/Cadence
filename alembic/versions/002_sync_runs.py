"""Add sync_runs table for Garmin pull sync history.

Revision ID: 002_sync_runs
Revises: 001_initial
Create Date: 2026-12-21
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "002_sync_runs"
down_revision: str | None = "001_initial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "sync_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("provider", sa.String(length=64), nullable=False, server_default="garmin"),
        sa.Column("status", sa.String(length=32), nullable=False, server_default="running"),
        sa.Column(
            "started_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "activities_fetched",
            sa.Integer(),
            nullable=False,
            server_default="0",
        ),
        sa.Column(
            "activities_created",
            sa.Integer(),
            nullable=False,
            server_default="0",
        ),
        sa.Column(
            "activities_upgraded",
            sa.Integer(),
            nullable=False,
            server_default="0",
        ),
        sa.Column(
            "health_days_synced",
            sa.Integer(),
            nullable=False,
            server_default="0",
        ),
        sa.Column("error_summary", sa.Text(), nullable=True),
        sa.Column("lookback_days", sa.Integer(), nullable=True),
    )
    op.create_index("ix_sync_runs_provider_started", "sync_runs", ["provider", "started_at"])
    op.create_index("ix_sync_runs_status", "sync_runs", ["status"])


def downgrade() -> None:
    op.drop_index("ix_sync_runs_status", table_name="sync_runs")
    op.drop_index("ix_sync_runs_provider_started", table_name="sync_runs")
    op.drop_table("sync_runs")
