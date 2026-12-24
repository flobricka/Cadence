"""Moving planned sessions, and what that means on Garmin."""

from datetime import UTC, date, datetime
from unittest.mock import MagicMock

import pytest
from app.models.activity import Activity
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from app.services.garmin_push import push_session, push_week, session_date_for
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


async def _plan(db: AsyncSession, *, start: date = date(2026, 12, 7)) -> TrainingPlan:
    done = Activity(
        sport="running",
        title="Easy",
        start_time=datetime(2026, 12, 8, 12, tzinfo=UTC),
        distance_m=4000,
        duration_s=1300,
        source="csv",
        has_streams=False,
    )
    db.add(done)
    await db.flush()
    plan = TrainingPlan(name="Rebuild", start_date=start, status="active")
    plan.sessions = [
        TrainingPlanSession(
            week_number=1, day_of_week=2, focus="Easy", completed_activity_id=done.id
        ),
        TrainingPlanSession(
            week_number=1, day_of_week=4, focus="Tempo", planned_distance_m=6000, zones="Z4"
        ),
        TrainingPlanSession(week_number=2, day_of_week=7, focus="Long", planned_distance_m=9000),
    ]
    db.add(plan)
    await db.commit()
    return plan


@pytest.mark.asyncio
async def test_move_requires_auth(client: AsyncClient) -> None:
    response = await client.patch(
        "/api/v1/training-plans/1/sessions",
        json={"moves": [{"session_id": 1, "week_number": 1, "day_of_week": 1}]},
    )
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_moves_apply_together(auth_client: AsyncClient, db_session: AsyncSession) -> None:
    plan = await _plan(db_session)
    _, tempo, long_run = plan.sessions
    response = await auth_client.patch(
        f"/api/v1/training-plans/{plan.id}/sessions",
        json={
            "moves": [
                {"session_id": tempo.id, "week_number": 2, "day_of_week": 3},
                {"session_id": long_run.id, "week_number": 2, "day_of_week": 6},
            ]
        },
    )
    assert response.status_code == 200, response.text
    placed = {s["focus"]: (s["week_number"], s["day_of_week"]) for s in response.json()["sessions"]}
    assert placed == {"Easy": (1, 2), "Tempo": (2, 3), "Long": (2, 6)}
    assert [s["focus"] for s in response.json()["sessions"]] == ["Easy", "Tempo", "Long"]


@pytest.mark.asyncio
async def test_one_bad_move_changes_nothing(
    auth_client: AsyncClient, db_session: AsyncSession
) -> None:
    plan = await _plan(db_session)
    easy, tempo, _ = plan.sessions
    url = f"/api/v1/training-plans/{plan.id}/sessions"
    good = {"session_id": tempo.id, "week_number": 1, "day_of_week": 5}
    for bad, status in [
        ({"session_id": easy.id, "week_number": 1, "day_of_week": 3}, 409),  # already run
        ({"session_id": 99999, "week_number": 1, "day_of_week": 3}, 404),
        ({"session_id": plan.sessions[2].id, "week_number": 9, "day_of_week": 3}, 409),
        ({"session_id": plan.sessions[2].id, "week_number": 1, "day_of_week": 8}, 422),
        (good, 422),  # the same session twice
    ]:
        response = await auth_client.patch(url, json={"moves": [good, bad]})
        assert response.status_code == status, response.text
    current = (await auth_client.get("/api/v1/training-plans")).json()["items"][0]["sessions"]
    assert next(s for s in current if s["focus"] == "Tempo")["day_of_week"] == 4


@pytest.mark.asyncio
async def test_weekday_is_right_when_a_plan_starts_midweek(db_session: AsyncSession) -> None:
    plan = await _plan(db_session, start=date(2026, 12, 9))  # a Wednesday
    when = session_date_for(plan, plan.sessions[1])
    assert when == date(2026, 12, 10)
    assert when.isoweekday() == 4


def _garmin() -> MagicMock:
    garmin = MagicMock()
    garmin.upload_workout.return_value = {"workoutId": 77}
    garmin.schedule_workout.side_effect = [
        {"workoutScheduleId": 501},
        {"workoutScheduleId": 502},
        {"workoutScheduleId": 503},
    ]
    return garmin


@pytest.mark.asyncio
async def test_resending_a_moved_session_clears_the_old_day(db_session: AsyncSession) -> None:
    plan = await _plan(db_session)
    tempo = plan.sessions[1]
    garmin = _garmin()
    await push_session(db_session, tempo, plan, client=garmin)
    garmin.unschedule_workout.assert_not_called()

    tempo.day_of_week = 6
    result = await push_session(db_session, tempo, plan, client=garmin)
    assert result.ok and result.detail is None
    garmin.schedule_workout.assert_called_with("77", "2026-12-12")
    garmin.unschedule_workout.assert_called_once_with("501")
    assert tempo.garmin_schedule_id == "502"


@pytest.mark.asyncio
async def test_old_day_is_looked_up_when_its_id_was_never_kept(db_session: AsyncSession) -> None:
    plan = await _plan(db_session)
    tempo = plan.sessions[1]
    tempo.garmin_workout_id = "77"
    tempo.garmin_scheduled_date = date(2026, 12, 9)
    garmin = _garmin()
    garmin.get_scheduled_workouts_by_period.return_value = [
        {"workoutScheduleId": 400, "workout": {"workoutId": 12}},
        {"workoutScheduleId": 401, "workout": {"workoutId": 77}},
    ]
    result = await push_session(db_session, tempo, plan, client=garmin)
    garmin.get_scheduled_workouts_by_period.assert_called_once_with("2026-12-09", "2026-12-09")
    garmin.unschedule_workout.assert_called_once_with("401")
    assert result.detail is None


@pytest.mark.asyncio
async def test_says_so_when_the_old_day_cannot_be_cleared(db_session: AsyncSession) -> None:
    plan = await _plan(db_session)
    tempo = plan.sessions[1]
    garmin = _garmin()
    garmin.unschedule_workout.side_effect = RuntimeError("Garmin is down")
    await push_session(db_session, tempo, plan, client=garmin)
    tempo.day_of_week = 5
    result = await push_session(db_session, tempo, plan, client=garmin)
    assert result.ok
    assert result.detail is not None and "Dec 10" in result.detail


@pytest.mark.asyncio
async def test_week_push_skips_finished_sessions(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    plan = await _plan(db_session)
    garmin = _garmin()

    async def client(_db: AsyncSession) -> MagicMock:
        return garmin

    monkeypatch.setattr("app.services.garmin_push._authenticated_client", client)
    result = await push_week(db_session, plan_id=plan.id, week_number=1)
    assert result["pushed"] == 1
    assert [r["session_id"] for r in result["results"]] == [plan.sessions[1].id]
