"""Training plan read-endpoint coverage."""

from datetime import date

import pytest
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


@pytest.mark.asyncio
async def test_training_plans_require_auth(client: AsyncClient) -> None:
    response = await client.get("/api/v1/training-plans")
    assert response.status_code == 401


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
    plan.sessions = [
        TrainingPlanSession(
            week_number=1,
            day_of_week=1,
            focus="Easy aerobic",
            planned_distance_m=8000,
            planned_duration_s=2700,
            zones="Z2",
            notes="Conversational pace",
        ),
        TrainingPlanSession(
            week_number=1,
            day_of_week=3,
            focus="Strides",
            planned_distance_m=10000,
            planned_duration_s=3300,
            zones="Z2–Z3",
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
    assert len(active["sessions"]) == 3
    assert active["sessions"][0]["focus"] == "Easy aerobic"

    filtered = await auth_client.get("/api/v1/training-plans", params={"status": "active"})
    assert filtered.status_code == 200
    filtered_body = filtered.json()
    assert filtered_body["total"] == 1
    assert filtered_body["items"][0]["id"] == active["id"]

    detail = await auth_client.get(f"/api/v1/training-plans/{active['id']}")
    assert detail.status_code == 200
    detail_body = detail.json()
    assert detail_body["description"] == "Aerobic base rebuild"
    assert detail_body["sessions"][1]["zones"] == "Z2–Z3"

    missing = await auth_client.get("/api/v1/training-plans/99999")
    assert missing.status_code == 404
