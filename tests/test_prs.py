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


@pytest.mark.asyncio
async def test_non_running_activities_do_not_set_race_prs(
    db_session: AsyncSession,
) -> None:
    """Fast bike/swim efforts near race distances must not become running PRs."""
    rows = [
        Activity(
            sport="running",
            title="Honest 5K",
            start_time=datetime(2024, 3, 1, 8, 0, tzinfo=UTC),
            distance_m=5000,
            duration_s=20 * 60,
            elevation_gain_m=20,
            source="csv",
            has_streams=False,
        ),
        Activity(
            sport="cycling",
            title="Fast 5 km ride",
            start_time=datetime(2024, 3, 2, 8, 0, tzinfo=UTC),
            distance_m=5000,
            duration_s=8 * 60,  # would crush the running PR if included
            elevation_gain_m=10,
            source="csv",
            has_streams=False,
        ),
        Activity(
            sport="indoor_cycling",
            title="Fast 10 km spin",
            start_time=datetime(2024, 3, 3, 8, 0, tzinfo=UTC),
            distance_m=10000,
            duration_s=15 * 60,
            elevation_gain_m=5,
            source="fit",
            has_streams=False,
        ),
        Activity(
            sport="swimming",
            title="Open water HM distance",
            start_time=datetime(2024, 3, 4, 8, 0, tzinfo=UTC),
            distance_m=21100,
            duration_s=30 * 60,
            elevation_gain_m=0,
            source="csv",
            has_streams=False,
        ),
        Activity(
            sport="walking",
            title="Long walk",
            start_time=datetime(2024, 3, 5, 8, 0, tzinfo=UTC),
            distance_m=25000,
            duration_s=5 * 3600,
            elevation_gain_m=900,
            source="csv",
            has_streams=False,
        ),
    ]
    db_session.add_all(rows)
    await db_session.commit()

    report = await compute_prs(db_session)
    by_label = {e.label: e for e in report.efforts}

    assert by_label["5K"].best_time_s == pytest.approx(20 * 60)
    assert by_label["10K"].best_time_s is None
    assert by_label["Half Marathon"].best_time_s is None
    assert report.longest_run.distance_m == pytest.approx(5000)
    assert report.biggest_climb.best_time_s == pytest.approx(20)


@pytest.mark.asyncio
async def test_running_variants_still_count_for_prs(db_session: AsyncSession) -> None:
    """Trail / treadmill / indoor / track running must still set race benchmarks."""
    rows = [
        Activity(
            sport="trail_running",
            title="Trail 5K",
            start_time=datetime(2024, 4, 1, 7, 0, tzinfo=UTC),
            distance_m=5010,
            duration_s=19 * 60,
            elevation_gain_m=120,
            source="csv",
            has_streams=False,
        ),
        Activity(
            sport="treadmill_running",
            title="Treadmill 10K",
            start_time=datetime(2024, 4, 2, 7, 0, tzinfo=UTC),
            distance_m=10005,
            duration_s=42 * 60,
            elevation_gain_m=0,
            source="fit",
            has_streams=False,
        ),
        Activity(
            sport="indoor_running",
            title="Indoor HM",
            start_time=datetime(2024, 4, 3, 7, 0, tzinfo=UTC),
            distance_m=21100,
            duration_s=1 * 3600 + 40 * 60,
            elevation_gain_m=50,
            source="csv",
            has_streams=False,
        ),
        Activity(
            sport="track_running",
            title="Track long",
            start_time=datetime(2024, 4, 4, 7, 0, tzinfo=UTC),
            distance_m=22000,
            duration_s=1 * 3600 + 45 * 60,
            elevation_gain_m=10,
            source="fit",
            has_streams=False,
        ),
    ]
    db_session.add_all(rows)
    await db_session.commit()

    report = await compute_prs(db_session)
    by_label = {e.label: e for e in report.efforts}

    assert by_label["5K"].best_time_s == pytest.approx(19 * 60)
    assert by_label["10K"].best_time_s == pytest.approx(42 * 60)
    assert by_label["Half Marathon"].best_time_s == pytest.approx(6000)
    assert report.longest_run.distance_m == pytest.approx(22000)
    assert report.biggest_climb.best_time_s == pytest.approx(120)
