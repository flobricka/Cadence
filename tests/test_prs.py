"""PR / best-efforts engine tests."""

from datetime import UTC, datetime

import pytest
from app.models.activity import Activity
from app.services.prs import compute_prs
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


async def _seed(session: AsyncSession) -> None:
    rows = [
        Activity(
            sport="running",
            title="5K A",
            start_time=datetime(2024, 3, 1, 8, 0, tzinfo=UTC),
            distance_m=5010,
            duration_s=19 * 60 + 30,  # 19:30
            elevation_gain_m=40,
            source="csv",
            has_streams=False,
        ),
        Activity(
            sport="running",
            title="5K B faster",
            start_time=datetime(2024, 4, 1, 8, 0, tzinfo=UTC),
            distance_m=5005,
            duration_s=18 * 60 + 45,  # 18:45 PR
            elevation_gain_m=35,
            source="csv",
            has_streams=False,
        ),
        Activity(
            sport="running",
            title="10K",
            start_time=datetime(2024, 5, 1, 8, 0, tzinfo=UTC),
            distance_m=10020,
            duration_s=41 * 60,  # 41:00
            elevation_gain_m=90,
            source="csv",
            has_streams=False,
        ),
        Activity(
            sport="running",
            title="HM",
            start_time=datetime(2024, 6, 1, 8, 0, tzinfo=UTC),
            distance_m=21100,
            duration_s=1 * 3600 + 32 * 60,  # 1:32
            elevation_gain_m=180,
            source="csv",
            has_streams=False,
        ),
        Activity(
            sport="running",
            title="Mountain",
            start_time=datetime(2024, 7, 1, 8, 0, tzinfo=UTC),
            distance_m=15000,
            duration_s=5400,
            elevation_gain_m=650,
            source="csv",
            has_streams=False,
        ),
    ]
    session.add_all(rows)
    await session.commit()


@pytest.mark.asyncio
async def test_compute_prs(db_session: AsyncSession) -> None:
    await _seed(db_session)
    report = await compute_prs(db_session)
    by_label = {e.label: e for e in report.efforts}

    assert by_label["5K"].best_time_s == pytest.approx(18 * 60 + 45)
    assert by_label["5K"].target_time_s == 1140
    assert by_label["5K"].time_gap_s == pytest.approx((18 * 60 + 45) - 1140)

    assert by_label["10K"].best_time_s == pytest.approx(41 * 60)
    assert by_label["Half Marathon"].best_time_s == pytest.approx(5520)

    assert report.longest_run.distance_m == pytest.approx(21100)
    assert report.biggest_climb.best_time_s == pytest.approx(650)  # elevation reused field


@pytest.mark.asyncio
async def test_prs_endpoint(auth_client: AsyncClient, db_session: AsyncSession) -> None:
    await _seed(db_session)
    response = await auth_client.get("/api/v1/prs")
    assert response.status_code == 200
    body = response.json()
    assert body["targets"]["5K"] == 1140
    labels = [e["label"] for e in body["efforts"]]
    assert labels == ["5K", "10K", "Half Marathon"]
