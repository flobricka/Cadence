"""Saved goals and interface settings."""

import pytest
from app.models.activity import Activity
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


@pytest.mark.asyncio
async def test_settings_require_auth(client: AsyncClient) -> None:
    assert (await client.get("/api/v1/settings")).status_code == 401
    assert (await client.patch("/api/v1/settings", json={})).status_code == 401


@pytest.mark.asyncio
async def test_defaults_come_from_the_environment(auth_client: AsyncClient) -> None:
    body = (await auth_client.get("/api/v1/settings")).json()
    assert body["goals"]["5K"] == {"target_time_s": 1140, "race_date": None}
    assert body["interface"]["kit"] == "munich"
    assert body["interface"]["seen_bests"] is None
    assert [b["id"] for b in body["interface"]["overview"]][:2] == ["week", "twelve"]


@pytest.mark.asyncio
async def test_saving_one_thing_keeps_the_rest(auth_client: AsyncClient) -> None:
    await auth_client.patch(
        "/api/v1/settings",
        json={"goals": {"10K": {"target_time_s": 2340, "race_date": "2027-05-09"}}},
    )
    await auth_client.patch("/api/v1/settings", json={"interface": {"kit": "lilac"}})
    await auth_client.patch(
        "/api/v1/settings",
        json={"interface": {"unit": "mi"}, "goals": {"5K": {"target_time_s": 1110}}},
    )
    body = (await auth_client.get("/api/v1/settings")).json()
    assert body["goals"]["10K"] == {"target_time_s": 2340, "race_date": "2027-05-09"}
    assert body["goals"]["5K"]["target_time_s"] == 1110
    assert body["goals"]["Half Marathon"]["target_time_s"] == 5400
    assert body["interface"]["kit"] == "lilac"
    assert body["interface"]["unit"] == "mi"


@pytest.mark.asyncio
async def test_saved_goal_drives_race_gaps(
    auth_client: AsyncClient, db_session: AsyncSession
) -> None:
    from datetime import UTC, datetime

    db_session.add(
        Activity(
            sport="running",
            title="5K",
            start_time=datetime(2026, 9, 13, 9, tzinfo=UTC),
            distance_m=5000,
            duration_s=1200,
            source="csv",
            has_streams=False,
        )
    )
    await db_session.commit()
    await auth_client.patch(
        "/api/v1/settings",
        json={"goals": {"5K": {"target_time_s": 1150, "race_date": "2027-04-18"}}},
    )
    body = (await auth_client.get("/api/v1/prs")).json()
    five = next(e for e in body["efforts"] if e["label"] == "5K")
    assert five["target_time_s"] == 1150
    assert five["time_gap_s"] == 50
    assert five["race_date"] == "2027-04-18"
    assert body["targets"]["5K"] == 1150


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "patch",
    [
        {"goals": {"5K": {"target_time_s": 60}}},
        {"goals": {"Marathon": {"target_time_s": 10000}}},
        {"interface": {"kit": "neon"}},
        {"interface": {"overview": [{"id": "week"}, {"id": "week"}]}},
        {"password": "x"},
    ],
)
async def test_bad_settings_are_refused(
    auth_client: AsyncClient, patch: dict[str, object]
) -> None:
    assert (await auth_client.patch("/api/v1/settings", json=patch)).status_code == 422


@pytest.mark.asyncio
async def test_missing_overview_blocks_are_added_back(auth_client: AsyncClient) -> None:
    await auth_client.patch(
        "/api/v1/settings",
        json={"interface": {"overview": [{"id": "latest", "wide": False, "hidden": True}]}},
    )
    overview = (await auth_client.get("/api/v1/settings")).json()["interface"]["overview"]
    assert overview[0] == {"id": "latest", "wide": False, "hidden": True}
    assert len(overview) == 6


@pytest.mark.asyncio
async def test_export_includes_settings(auth_client: AsyncClient) -> None:
    await auth_client.patch("/api/v1/settings", json={"interface": {"motion": "calm"}})
    body = (await auth_client.get("/api/v1/export/json")).json()
    assert body["settings"]["interface"]["motion"] == "calm"
