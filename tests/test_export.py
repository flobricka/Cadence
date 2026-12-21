"""Full JSON export tests."""

from datetime import UTC, date, datetime

import pytest
from app.models.activity import Activity
from app.models.daily_health import DailyHealth
from app.models.personal_record import PersonalRecord
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


@pytest.mark.asyncio
async def test_export_json(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    activity = Activity(
        sport="running",
        title="Export Run",
        start_time=datetime(2024, 10, 1, 7, 0, tzinfo=UTC),
        distance_m=5000,
        duration_s=1500,
        source="csv",
        has_streams=False,
    )
    db_session.add(activity)
    await db_session.flush()
    db_session.add(
        PersonalRecord(
            distance_label="5K",
            distance_m=5000,
            best_time_s=1500,
            activity_id=activity.id,
            achieved_at=activity.start_time,
        )
    )
    plan = TrainingPlan(name="Rebuild", status="active", start_date=date(2024, 10, 1))
    plan.sessions.append(
        TrainingPlanSession(week_number=1, focus="Easy", planned_distance_m=8000)
    )
    db_session.add(plan)
    db_session.add(
        DailyHealth(day=date(2024, 10, 1), resting_hr=48, hrv=72, sleep_seconds=25000)
    )
    await db_session.commit()

    response = await auth_client.get("/api/v1/export/json")
    assert response.status_code == 200
    body = response.json()
    assert "exported_at" in body
    assert len(body["activities"]) == 1
    assert body["activities"][0]["title"] == "Export Run"
    assert len(body["personal_records"]) == 1
    assert len(body["training_plans"]) == 1
    assert body["training_plans"][0]["sessions"][0]["focus"] == "Easy"
    assert len(body["daily_health"]) == 1
    assert body["daily_health"][0]["resting_hr"] == 48
