"""Regression tests for activity upsert merge — preserve user-edited title/notes."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from app.models.activity import Activity
from app.services.activity_upsert import ActivityPayload, upsert_activity
from app.services.csv_import import import_garmin_csv
from app.services.fit_import import import_fit_file
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from tests.fit_builder import build_fit


def _fit_payload(
    *,
    garmin_activity_id: str = "9001",
    title: str | None = "fr265_small",
    notes: str | None = "raw",
    start: datetime | None = None,
    distance_m: float = 5000.0,
    duration_s: float = 1500.0,
    avg_hr: float | None = 155.0,
    series: dict | None = None,
) -> ActivityPayload:
    start = start or datetime(2024, 12, 21, 8, 0, tzinfo=UTC)
    return ActivityPayload(
        garmin_activity_id=garmin_activity_id,
        sport="running",
        title=title,
        start_time=start,
        duration_s=duration_s,
        moving_time_s=duration_s,
        distance_m=distance_m,
        elevation_gain_m=40.0,
        elevation_loss_m=35.0,
        avg_hr=avg_hr,
        max_hr=172.0,
        avg_cadence=170.0,
        max_cadence=185.0,
        avg_pace_s_per_km=duration_s / (distance_m / 1000.0),
        best_pace_s_per_km=None,
        calories=320.0,
        source="fit",
        notes=notes,
        splits=[{"distance_m": distance_m, "duration_s": duration_s}],
        series=series
        or {
            "timestamps": [start.isoformat()],
            "hr": [avg_hr],
            "distance": [distance_m],
        },
    )


@pytest.mark.asyncio
async def test_fit_resync_preserves_custom_title_and_notes(
    db_session: AsyncSession,
) -> None:
    """Re-importing the same FIT activity must not clobber MCP/UI title/notes."""
    custom_title = "Frostbite Solstice Lap 1"
    custom_notes = "Icy sidewalks; kept Z2"

    first = await upsert_activity(
        db_session,
        _fit_payload(title="fr265_small", notes=None, avg_hr=148.0),
    )
    await db_session.flush()
    assert first.created is True

    first.activity.title = custom_title
    first.activity.notes = custom_notes
    await db_session.flush()

    second = await upsert_activity(
        db_session,
        _fit_payload(title="fr265_small", notes="raw", avg_hr=160.0),
    )
    await db_session.commit()

    assert second.created is False
    activity = (
        await db_session.execute(
            select(Activity).where(Activity.garmin_activity_id == "9001")
        )
    ).scalar_one()
    assert activity.title == custom_title
    assert activity.notes == custom_notes
    # Telemetry still upgrades from the richer re-sync payload.
    assert activity.avg_hr == pytest.approx(160.0)
    assert activity.source == "fit"


@pytest.mark.asyncio
@pytest.mark.parametrize("blank_title", [None, ""])
async def test_fit_upsert_fills_blank_title(
    db_session: AsyncSession,
    blank_title: str | None,
) -> None:
    """Blank/None title on an existing row still accepts FIT device title."""
    created = await upsert_activity(
        db_session,
        _fit_payload(title=None, notes=None, garmin_activity_id="9002"),
    )
    await db_session.flush()
    created.activity.title = blank_title
    await db_session.flush()

    result = await upsert_activity(
        db_session,
        _fit_payload(title="fr265_small", notes=None, garmin_activity_id="9002"),
    )
    await db_session.commit()

    assert result.created is False
    assert result.activity.title == "fr265_small"


@pytest.mark.asyncio
async def test_csv_to_fit_upgrade_preserves_meaningful_title(
    db_session: AsyncSession,
) -> None:
    """CSV→FIT upgrade keeps the CSV title while upgrading telemetry and streams."""
    csv = (
        "Activity Type,Date,Title,Distance,Calories,Time,Avg HR,Max HR,"
        "Avg Pace,Total Ascent,Activity ID\n"
        "Running,2024-06-01 07:30:00,Morning 5K,5.02,320,0:24:10,148,172,"
        "4:48,42,1001\n"
    )
    csv_summary = await import_garmin_csv(db_session, csv)
    await db_session.commit()
    assert csv_summary.created == 1

    blob = build_fit(
        start=datetime(2024, 6, 1, 7, 30, tzinfo=UTC),
        distance_m=5020.0,
        duration_s=1450.0,
        activity_id=1001,
        avg_hr=151,
    )
    fit_summary, result = await import_fit_file(
        db_session, blob, garmin_activity_id="1001"
    )
    await db_session.commit()

    assert fit_summary.created == 0
    assert fit_summary.upgraded == 1
    assert result.upgraded is True

    activity = (
        await db_session.execute(
            select(Activity)
            .options(selectinload(Activity.stream))
            .where(Activity.garmin_activity_id == "1001")
        )
    ).scalar_one()
    assert activity.title == "Morning 5K"
    assert activity.source == "fit"
    assert activity.has_streams is True
    assert activity.stream is not None
    assert activity.stream.splits
    assert activity.avg_hr == pytest.approx(151.0)
