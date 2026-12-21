"""FIT import and CSV→FIT dedup upgrade tests."""

from datetime import UTC, datetime

import pytest
from app.models.activity import Activity
from app.services.csv_import import import_garmin_csv
from app.services.fit_import import import_fit_file, parse_fit_bytes
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from tests.fit_builder import build_fit


@pytest.mark.asyncio
async def test_fit_parse_extracts_summary_and_streams() -> None:
    start = datetime(2024, 6, 1, 7, 30, tzinfo=UTC)
    blob = build_fit(
        start=start,
        distance_m=5020.0,
        duration_s=1450.0,
        activity_id=1001,
    )
    payload = parse_fit_bytes(blob)
    assert payload.start_time == start
    assert payload.distance_m == pytest.approx(5020.0, rel=1e-3)
    assert payload.duration_s == pytest.approx(1450.0, rel=1e-3)
    assert payload.avg_hr == pytest.approx(150.0)
    assert payload.splits
    assert payload.series is not None
    assert len(payload.series["hr"]) == 3
    assert payload.series["lat"][0] == pytest.approx(48.8566, abs=1e-4)


@pytest.mark.asyncio
async def test_fit_import_creates_activity(db_session: AsyncSession) -> None:
    start = datetime(2024, 7, 1, 6, 0, tzinfo=UTC)
    blob = build_fit(start=start, distance_m=8000.0, duration_s=2400.0, activity_id=2002)
    summary, result = await import_fit_file(db_session, blob)
    await db_session.commit()
    assert summary.created == 1
    assert result.activity.has_streams is True
    assert result.activity.source == "fit"


@pytest.mark.asyncio
async def test_csv_then_fit_upgrades_without_duplicate(
    db_session: AsyncSession,
) -> None:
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
    )
    fit_summary, result = await import_fit_file(db_session, blob, garmin_activity_id="1001")
    await db_session.commit()

    assert fit_summary.created == 0
    assert fit_summary.updated == 1
    assert fit_summary.upgraded == 1
    assert result.upgraded is True

    count = (await db_session.execute(select(func.count()).select_from(Activity))).scalar_one()
    assert count == 1

    activity = (
        await db_session.execute(
            select(Activity)
            .options(selectinload(Activity.stream))
            .where(Activity.garmin_activity_id == "1001")
        )
    ).scalar_one()
    assert activity.source == "fit"
    assert activity.has_streams is True
    assert activity.stream is not None
    assert activity.stream.splits


@pytest.mark.asyncio
async def test_csv_fit_dedup_by_time_distance_fallback(
    db_session: AsyncSession,
) -> None:
    """When CSV lacks Activity ID, match on (start_time, distance)."""
    csv = (
        "Activity Type,Date,Title,Distance,Time,Avg HR\n"
        "Running,2024-08-01 06:15:00,Park Loop,7.50,0:36:00,145\n"
    )
    await import_garmin_csv(db_session, csv)
    await db_session.commit()

    blob = build_fit(
        start=datetime(2024, 8, 1, 6, 15, tzinfo=UTC),
        distance_m=7500.0,
        duration_s=2160.0,
        activity_id=None,
    )
    # Clear serial so garmin id doesn't uniquely match; rely on time+distance
    summary, _ = await import_fit_file(db_session, blob)
    await db_session.commit()
    assert summary.updated == 1
    assert summary.upgraded == 1
    count = (await db_session.execute(select(func.count()).select_from(Activity))).scalar_one()
    assert count == 1


@pytest.mark.asyncio
async def test_fit_import_via_api(auth_client: AsyncClient) -> None:
    blob = build_fit(
        start=datetime(2024, 9, 1, 7, 0, tzinfo=UTC),
        distance_m=5000.0,
        duration_s=1500.0,
        activity_id=3003,
    )
    response = await auth_client.post(
        "/api/v1/imports/fit",
        files={"file": ("run.fit", blob, "application/octet-stream")},
        data={"garmin_activity_id": "3003"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["created"] == 1
    assert body["activity_id"] is not None

    detail = await auth_client.get(f"/api/v1/activities/{body['activity_id']}")
    assert detail.status_code == 200
    assert detail.json()["has_streams"] is True
    assert detail.json()["stream"]["series"] is not None
