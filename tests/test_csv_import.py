"""Garmin CSV import tests."""

import pytest
from app.models.activity import Activity
from app.services.csv_import import import_garmin_csv
from app.services.parsing import (
    is_running_sport,
    normalize_sport,
    parse_duration_seconds,
    parse_pace_s_per_km,
    sports_compatible,
)
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession


def test_duration_and_pace_parsers() -> None:
    assert parse_duration_seconds("0:24:10") == 1450
    assert parse_duration_seconds("24:10") == 1450
    assert parse_duration_seconds("1:38:00") == 5880
    assert parse_duration_seconds("--") is None
    assert parse_pace_s_per_km("4:48") == 288
    assert parse_pace_s_per_km("4:48 /km") == 288


def test_running_sport_taxonomy() -> None:
    assert normalize_sport("Trail Running") == "trail_running"
    assert normalize_sport("Treadmill Running") == "treadmill_running"
    assert normalize_sport("Track Running") == "track_running"
    assert is_running_sport("running")
    assert is_running_sport("trail_running")
    assert is_running_sport("treadmill_running")
    assert is_running_sport("indoor_running")
    assert is_running_sport("track_running")
    assert is_running_sport("virtual_run")
    assert not is_running_sport("cycling")
    assert not is_running_sport("indoor_cycling")
    assert not is_running_sport("swimming")
    assert not is_running_sport("walking")
    assert not is_running_sport("hiking")
    assert sports_compatible("running", "trail_running")
    assert sports_compatible("cycling", "indoor_cycling")
    assert not sports_compatible("running", "cycling")


@pytest.mark.asyncio
async def test_csv_import_creates_activities(
    db_session: AsyncSession,
    sample_csv: str,
) -> None:
    summary = await import_garmin_csv(db_session, sample_csv)
    await db_session.commit()
    assert summary.created == 4
    assert summary.skipped == 0

    count = (await db_session.execute(select(func.count()).select_from(Activity))).scalar_one()
    assert count == 4

    five_k = (
        await db_session.execute(
            select(Activity).where(Activity.garmin_activity_id == "1001")
        )
    ).scalar_one()
    assert five_k.distance_m == pytest.approx(5020.0, rel=1e-3)
    assert five_k.duration_s == pytest.approx(1450.0)
    assert five_k.avg_hr == pytest.approx(148.0)
    assert five_k.elevation_gain_m == pytest.approx(42.0)
    assert five_k.elevation_loss_m is None  # `--` placeholder
    assert five_k.sport == "running"


@pytest.mark.asyncio
async def test_csv_import_via_api(auth_client: AsyncClient, sample_csv: str) -> None:
    response = await auth_client.post(
        "/api/v1/imports/csv",
        files={"file": ("activities.csv", sample_csv.encode(), "text/csv")},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["created"] == 4

    listing = await auth_client.get("/api/v1/activities")
    assert listing.status_code == 200
    assert listing.json()["total"] == 4
