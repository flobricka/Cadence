"""Annual heatmap and streak tests."""

from datetime import UTC, date, datetime, timedelta

import pytest
from app.models.activity import Activity
from app.services.heatmap import build_heatmap, compute_streaks, count_quiet_weeks
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


def test_streak_helpers() -> None:
    days = {
        date(2024, 1, 1),
        date(2024, 1, 2),
        date(2024, 1, 3),
        date(2024, 1, 10),
        date(2024, 1, 11),
    }
    current, longest = compute_streaks(days, today=date(2024, 1, 11))
    assert current == 2
    assert longest == 3
    assert count_quiet_weeks(days, 2024) > 40


@pytest.mark.asyncio
async def test_heatmap_report(db_session: AsyncSession) -> None:
    base = date(2024, 2, 1)
    for i in range(5):
        day = base + timedelta(days=i)
        db_session.add(
            Activity(
                sport="running",
                title=f"Run {i}",
                start_time=datetime(day.year, day.month, day.day, 7, 0, tzinfo=UTC),
                distance_m=5000 + i * 100,
                duration_s=1500,
                source="csv",
                has_streams=False,
            )
        )
    await db_session.commit()

    report = await build_heatmap(db_session, 2024, today=date(2024, 2, 5))
    assert report.total_activities == 5
    assert report.longest_streak == 5
    assert report.current_streak == 5
    assert len(report.days) == 366  # 2024 leap year
    active = [d for d in report.days if d.count > 0]
    assert len(active) == 5


@pytest.mark.asyncio
async def test_heatmap_endpoint(auth_client: AsyncClient, db_session: AsyncSession) -> None:
    db_session.add(
        Activity(
            sport="running",
            title="NYD",
            start_time=datetime(2025, 1, 1, 9, 0, tzinfo=UTC),
            distance_m=3000,
            duration_s=900,
            source="csv",
            has_streams=False,
        )
    )
    await db_session.commit()
    response = await auth_client.get("/api/v1/analytics/heatmap?year=2025")
    assert response.status_code == 200
    body = response.json()
    assert body["year"] == 2025
    assert body["total_activities"] == 1
    assert "quiet_weeks" in body
