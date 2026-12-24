"""Earlier runs to race against."""

from datetime import UTC, datetime

import pytest
from app.models.activity import Activity
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


def _run(day: int, distance: float, seconds: float, **extra: object) -> Activity:
    values: dict[str, object] = {
        "sport": "running",
        "title": f"Day {day}",
        "start_time": datetime(2026, 5, day, 8, tzinfo=UTC),
        "distance_m": distance,
        "duration_s": seconds,
        "source": "fit",
        "has_streams": True,
        **extra,
    }
    return Activity(**values)


@pytest.mark.asyncio
async def test_rivals_are_earlier_and_comparable(
    auth_client: AsyncClient, db_session: AsyncSession
) -> None:
    runs = [
        _run(1, 10_100, 2600),
        _run(2, 9_900, 2500, sport="trail_running"),  # the fastest
        _run(3, 10_050, 2700),  # the latest
        _run(4, 10_000, 1500, sport="cycling"),
        _run(5, 10_000, 2400, has_streams=False),
        _run(6, 12_000, 2900),
        _run(10, 10_000, 2650),  # the run itself
        _run(12, 10_000, 2300),  # later
    ]
    db_session.add_all(runs)
    await db_session.commit()

    body = (await auth_client.get(f"/api/v1/activities/{runs[6].id}/rivals")).json()
    assert body["last"]["title"] == "Day 3"
    assert body["best"]["title"] == "Day 2"

    first = (await auth_client.get(f"/api/v1/activities/{runs[0].id}/rivals")).json()
    assert first == {"last": None, "best": None}
    assert (await auth_client.get("/api/v1/activities/99999/rivals")).status_code == 404
