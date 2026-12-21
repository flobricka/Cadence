"""Full-archive dashboard aggregation coverage."""

from datetime import UTC, datetime

import pytest
from app.models.activity import Activity
from app.services.dashboard_archive import build_dashboard_archive
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


@pytest.mark.asyncio
async def test_dashboard_archive_requires_auth(client: AsyncClient) -> None:
    response = await client.get("/api/v1/dashboard/archive")
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_dashboard_archive_empty(auth_client: AsyncClient) -> None:
    response = await auth_client.get(
        "/api/v1/dashboard/archive",
        params={"year_from": 2017, "year_to": 2018},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total_activities"] == 0
    assert body["total_distance_m"] == 0
    assert body["first_year"] is None
    assert len(body["ridgeline"]) == 2
    assert body["ridgeline"][0]["months"] == [0.0] * 12
    assert len(body["monthly_by_sport"]) == 24
    assert all(
        row["running"] == 0 and row["cycling"] == 0 and row["other"] == 0
        for row in body["monthly_by_sport"]
    )


@pytest.mark.asyncio
async def test_dashboard_archive_aggregates_beyond_page_size(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    # More than the activities list page_size cap (100).
    for i in range(120):
        year = 2018 if i < 60 else 2019
        month = (i % 12) + 1
        sport = "running" if i % 3 else "cycling"
        db_session.add(
            Activity(
                sport=sport,
                title=f"Act {i}",
                start_time=datetime(year, month, 1, 8, 0, tzinfo=UTC),
                distance_m=1000.0,
                duration_s=300,
                source="csv",
                has_streams=False,
            )
        )
    await db_session.commit()

    listed = await auth_client.get("/api/v1/activities", params={"page_size": 100})
    assert listed.status_code == 200
    assert listed.json()["total"] == 120
    assert len(listed.json()["items"]) == 100

    archive = await auth_client.get(
        "/api/v1/dashboard/archive",
        params={"year_from": 2018, "year_to": 2019},
    )
    assert archive.status_code == 200, archive.text
    body = archive.json()
    assert body["total_activities"] == 120
    assert body["total_distance_m"] == pytest.approx(120_000.0)
    assert body["first_year"] == 2018
    assert len(body["ridgeline"]) == 2
    assert sum(body["ridgeline"][0]["months"]) == pytest.approx(60.0)
    assert sum(body["ridgeline"][1]["months"]) == pytest.approx(60.0)
    sport_total = sum(
        row["running"] + row["cycling"] + row["other"] for row in body["monthly_by_sport"]
    )
    assert sport_total == pytest.approx(120.0)


@pytest.mark.asyncio
async def test_dashboard_archive_sport_filter(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    db_session.add_all(
        [
            Activity(
                sport="running",
                title="Run",
                start_time=datetime(2020, 3, 1, 7, 0, tzinfo=UTC),
                distance_m=5000,
                duration_s=1500,
                source="csv",
                has_streams=False,
            ),
            Activity(
                sport="cycling",
                title="Ride",
                start_time=datetime(2020, 3, 2, 7, 0, tzinfo=UTC),
                distance_m=20000,
                duration_s=3600,
                source="csv",
                has_streams=False,
            ),
        ]
    )
    await db_session.commit()

    response = await auth_client.get(
        "/api/v1/dashboard/archive",
        params={"year_from": 2020, "year_to": 2020, "sport": "running"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["total_activities"] == 1
    assert body["total_distance_m"] == pytest.approx(5000.0)
    march = next(row for row in body["monthly_by_sport"] if row["month"] == 3)
    assert march["running"] == pytest.approx(5.0)
    assert march["cycling"] == 0.0


@pytest.mark.asyncio
async def test_build_dashboard_archive_service(db_session: AsyncSession) -> None:
    db_session.add(
        Activity(
            sport="strength",
            title="Gym",
            start_time=datetime(2021, 6, 15, 18, 0, tzinfo=UTC),
            distance_m=0,
            duration_s=2400,
            source="csv",
            has_streams=False,
        )
    )
    await db_session.commit()
    report = await build_dashboard_archive(db_session, year_from=2021, year_to=2021)
    assert report.total_activities == 1
    assert report.first_year == 2021
    june = next(row for row in report.monthly_by_sport if row.month == 6)
    assert june.other == 0.0
