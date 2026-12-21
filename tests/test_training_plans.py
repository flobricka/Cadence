"""Training plan read-endpoint coverage."""

from datetime import date

import pytest
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from app.services.training_plan_order import sort_sessions
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


@pytest.mark.asyncio
async def test_training_plans_require_auth(client: AsyncClient) -> None:
    response = await client.get("/api/v1/training-plans")
    assert response.status_code == 401


def test_sort_sessions_mon_to_sun() -> None:
    # day_of_week stored as 1=Mon … 7=Sun; ascending yields Mon→Sun.
    sessions = [
        TrainingPlanSession(
            id=1,
            plan_id=1,
            week_number=1,
            day_of_week=5,  # Fri
            focus="Fri",
        ),
        TrainingPlanSession(
            id=2,
            plan_id=1,
            week_number=1,
            day_of_week=6,  # Sat
            focus="Sat",
        ),
        TrainingPlanSession(
            id=3,
            plan_id=1,
            week_number=1,
            day_of_week=3,  # Wed
            focus="Wed",
        ),
        TrainingPlanSession(
            id=4,
            plan_id=1,
            week_number=1,
            day_of_week=1,  # Mon
            focus="Mon",
        ),
        TrainingPlanSession(
            id=5,
            plan_id=1,
            week_number=2,
            day_of_week=2,
            focus="Wk2 Tue",
        ),
        TrainingPlanSession(
            id=6,
            plan_id=1,
            week_number=1,
            day_of_week=None,
            focus="TBD",
        ),
    ]
    ordered = sort_sessions(sessions)
    assert [s.focus for s in ordered] == ["Mon", "Wed", "Fri", "Sat", "TBD", "Wk2 Tue"]


@pytest.mark.asyncio
async def test_list_and_get_training_plans(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    plan = TrainingPlan(
        name="5-week rebuild",
        description="Aerobic base rebuild",
        start_date=date(2025, 10, 6),
        end_date=date(2025, 11, 9),
        status="active",
    )
    # Insert out of weekday order to prove the API returns Mon→Sun.
    plan.sessions = [
        TrainingPlanSession(
            week_number=1,
            day_of_week=5,
            focus="Friday strides",
            planned_distance_m=10000,
            planned_duration_s=3300,
            zones="Z2–Z3",
        ),
        TrainingPlanSession(
            week_number=1,
            day_of_week=6,
            focus="Saturday long",
            planned_distance_m=16000,
            planned_duration_s=5400,
            zones="Z2",
        ),
        TrainingPlanSession(
            week_number=1,
            day_of_week=3,
            focus="Wednesday easy",
            planned_distance_m=8000,
            planned_duration_s=2700,
            zones="Z2",
            notes="Conversational pace",
        ),
        TrainingPlanSession(
            week_number=1,
            day_of_week=1,
            focus="Monday easy",
            planned_distance_m=7000,
            planned_duration_s=2400,
            zones="Z2",
        ),
        TrainingPlanSession(
            week_number=2,
            day_of_week=6,
            focus="Long run",
            planned_distance_m=16000,
            planned_duration_s=5400,
            zones="Z2",
            completed_activity_id=None,
        ),
    ]
    archived = TrainingPlan(
        name="2024 base",
        status="archived",
        start_date=date(2024, 1, 1),
        end_date=date(2024, 3, 1),
    )
    db_session.add_all([plan, archived])
    await db_session.commit()

    listed = await auth_client.get("/api/v1/training-plans")
    assert listed.status_code == 200, listed.text
    body = listed.json()
    assert body["total"] == 2
    assert len(body["items"]) == 2
    active = next(p for p in body["items"] if p["status"] == "active")
    assert active["name"] == "5-week rebuild"
    assert len(active["sessions"]) == 5
    week1 = [s for s in active["sessions"] if s["week_number"] == 1]
    assert [s["focus"] for s in week1] == [
        "Monday easy",
        "Wednesday easy",
        "Friday strides",
        "Saturday long",
    ]
    assert [s["day_of_week"] for s in week1] == [1, 3, 5, 6]

    filtered = await auth_client.get("/api/v1/training-plans", params={"status": "active"})
    assert filtered.status_code == 200
    filtered_body = filtered.json()
    assert filtered_body["total"] == 1
    assert filtered_body["items"][0]["id"] == active["id"]

    detail = await auth_client.get(f"/api/v1/training-plans/{active['id']}")
    assert detail.status_code == 200
    detail_body = detail.json()
    assert detail_body["description"] == "Aerobic base rebuild"
    assert detail_body["sessions"][0]["focus"] == "Monday easy"
    assert detail_body["sessions"][2]["zones"] == "Z2–Z3"

    missing = await auth_client.get("/api/v1/training-plans/99999")
    assert missing.status_code == 404
