"""AI coaching proposals — generate / accept / reject / undo invariants."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import pytest
from app.models.activity import Activity
from app.models.daily_health import DailyHealth
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload


async def _seed_plan(db: AsyncSession) -> TrainingPlan:
    plan = TrainingPlan(
        name="5-week rebuild",
        description="Aerobic base rebuild",
        start_date=date.today() - timedelta(days=14),
        end_date=date.today() + timedelta(days=21),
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
            notes="Conversational",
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
        ),
    ]
    db.add(plan)
    await db.commit()
    loaded = (
        await db.execute(
            select(TrainingPlan)
            .options(selectinload(TrainingPlan.sessions))
            .where(TrainingPlan.id == plan.id)
        )
    ).scalar_one()
    return loaded


@pytest.mark.asyncio
async def test_proposals_require_auth(client: AsyncClient) -> None:
    assert (await client.get("/api/v1/coaching/proposals")).status_code == 401
    assert (await client.post("/api/v1/coaching/proposals/generate")).status_code == 401
    assert (
        await client.post(
            "/api/v1/coaching/proposals",
            json={
                "title": "x",
                "summary": "y",
                "reason": "z",
                "evidence": [],
                "proposed_changes": [],
            },
        )
    ).status_code == 401
    assert (await client.post("/api/v1/coaching/proposals/1/accept")).status_code == 401
    assert (await client.post("/api/v1/coaching/proposals/1/reject")).status_code == 401
    assert (await client.post("/api/v1/coaching/proposals/1/undo")).status_code == 401


@pytest.mark.asyncio
async def test_create_list_and_filter_proposals(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    plan = await _seed_plan(db_session)
    session_id = plan.sessions[0].id

    created = await auth_client.post(
        "/api/v1/coaching/proposals",
        json={
            "training_plan_id": plan.id,
            "title": "Ease Tuesday",
            "summary": "Trim distance",
            "reason": "Load management",
            "evidence": [
                {
                    "type": "weekly_volume_delta",
                    "label": "Volume",
                    "value": 0.25,
                    "detail": "+25%",
                }
            ],
            "proposed_changes": [
                {
                    "session_id": session_id,
                    "before": {"planned_distance_m": 8000, "zones": "Z2"},
                    "after": {"planned_distance_m": 6000, "zones": "Z1–Z2"},
                }
            ],
        },
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["status"] == "pending"
    assert body["previous_snapshot"] is None
    assert body["proposed_changes"][0]["after"]["planned_distance_m"] == 6000

    # Create must not mutate the plan session.
    await db_session.refresh(plan.sessions[0])
    assert plan.sessions[0].planned_distance_m == 8000

    listed = await auth_client.get("/api/v1/coaching/proposals")
    assert listed.status_code == 200
    assert listed.json()["total"] == 1

    filtered = await auth_client.get(
        "/api/v1/coaching/proposals", params={"status": "pending"}
    )
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1

    empty = await auth_client.get(
        "/api/v1/coaching/proposals", params={"status": "accepted"}
    )
    assert empty.json()["total"] == 0


@pytest.mark.asyncio
async def test_generate_creates_pending_without_mutating_plan(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    plan = await _seed_plan(db_session)
    original = {
        s.id: (s.planned_distance_m, s.focus, s.zones) for s in plan.sessions
    }

    now = datetime.now(UTC)
    # Prior week ~20 km, current week ~30 km → >20% jump.
    for i, dist in enumerate([10000, 10000]):
        db_session.add(
            Activity(
                sport="running",
                title=f"Prior {i}",
                start_time=now - timedelta(days=10 + i),
                duration_s=3600,
                distance_m=dist,
                avg_hr=140,
                avg_pace_s_per_km=300,
                source="csv",
            )
        )
    for i, dist in enumerate([12000, 10000, 8000]):
        db_session.add(
            Activity(
                sport="running",
                title=f"Recent {i}",
                start_time=now - timedelta(days=2 + i),
                duration_s=3600,
                distance_m=dist,
                avg_hr=145,
                avg_pace_s_per_km=310,
                source="csv",
            )
        )
    await db_session.commit()

    response = await auth_client.post("/api/v1/coaching/proposals/generate")
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["created"] >= 1
    assert all(item["status"] == "pending" for item in payload["items"])
    assert any("volume" in item["title"].lower() for item in payload["items"])

    # Reload sessions — distances/foci must be unchanged.
    refreshed = (
        await db_session.execute(
            select(TrainingPlanSession).where(TrainingPlanSession.plan_id == plan.id)
        )
    ).scalars().all()
    for session in refreshed:
        assert (session.planned_distance_m, session.focus, session.zones) == original[
            session.id
        ]


@pytest.mark.asyncio
async def test_accept_snapshots_applies_and_undo_restores(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    plan = await _seed_plan(db_session)
    session = plan.sessions[0]
    original_distance = session.planned_distance_m
    original_focus = session.focus
    original_zones = session.zones

    created = await auth_client.post(
        "/api/v1/coaching/proposals",
        json={
            "training_plan_id": plan.id,
            "title": "Cut easy day",
            "summary": "Reduce distance",
            "reason": "Recovery",
            "evidence": [{"type": "manual", "label": "Coach note", "detail": "test"}],
            "proposed_changes": [
                {
                    "session_id": session.id,
                    "before": {
                        "planned_distance_m": original_distance,
                        "focus": original_focus,
                        "zones": original_zones,
                    },
                    "after": {
                        "planned_distance_m": 5500,
                        "focus": "Recovery shakeout",
                        "zones": "Z1",
                    },
                }
            ],
        },
    )
    assert created.status_code == 201, created.text
    proposal_id = created.json()["id"]

    accepted = await auth_client.post(f"/api/v1/coaching/proposals/{proposal_id}/accept")
    assert accepted.status_code == 200, accepted.text
    accepted_body = accepted.json()
    assert accepted_body["status"] == "accepted"
    assert accepted_body["reviewed_at"] is not None
    snap = accepted_body["previous_snapshot"]
    assert snap is not None
    assert snap["sessions"][0]["planned_distance_m"] == original_distance

    await db_session.refresh(session)
    assert session.planned_distance_m == 5500
    assert session.focus == "Recovery shakeout"
    assert session.zones == "Z1"

    # Double-accept → 409
    again = await auth_client.post(f"/api/v1/coaching/proposals/{proposal_id}/accept")
    assert again.status_code == 409

    undone = await auth_client.post(f"/api/v1/coaching/proposals/{proposal_id}/undo")
    assert undone.status_code == 200, undone.text
    assert undone.json()["status"] == "undone"
    assert undone.json()["undone_at"] is not None

    await db_session.refresh(session)
    assert session.planned_distance_m == original_distance
    assert session.focus == original_focus
    assert session.zones == original_zones

    # Undo again → 409
    undo_again = await auth_client.post(f"/api/v1/coaching/proposals/{proposal_id}/undo")
    assert undo_again.status_code == 409


@pytest.mark.asyncio
async def test_reject_leaves_plan_untouched(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    plan = await _seed_plan(db_session)
    session = plan.sessions[1]
    original = (session.planned_distance_m, session.focus, session.zones)

    created = await auth_client.post(
        "/api/v1/coaching/proposals",
        json={
            "training_plan_id": plan.id,
            "title": "Skip this",
            "summary": "No",
            "reason": "Too aggressive",
            "evidence": [],
            "proposed_changes": [
                {
                    "session_id": session.id,
                    "before": {"planned_distance_m": session.planned_distance_m},
                    "after": {"planned_distance_m": 1000},
                }
            ],
        },
    )
    proposal_id = created.json()["id"]

    rejected = await auth_client.post(
        f"/api/v1/coaching/proposals/{proposal_id}/reject",
        json={"rejection_note": "Keeping the plan as-is"},
    )
    assert rejected.status_code == 200, rejected.text
    body = rejected.json()
    assert body["status"] == "rejected"
    assert body["rejection_note"] == "Keeping the plan as-is"
    assert body["previous_snapshot"] is None

    await db_session.refresh(session)
    assert (session.planned_distance_m, session.focus, session.zones) == original

    # Reject again / undo rejected → 409
    assert (
        await auth_client.post(f"/api/v1/coaching/proposals/{proposal_id}/reject")
    ).status_code == 409
    assert (
        await auth_client.post(f"/api/v1/coaching/proposals/{proposal_id}/undo")
    ).status_code == 409
    assert (
        await auth_client.post(f"/api/v1/coaching/proposals/{proposal_id}/accept")
    ).status_code == 409


@pytest.mark.asyncio
async def test_generate_fatigue_and_5k_signals(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    await _seed_plan(db_session)
    now = datetime.now(UTC)
    today = now.date()

    # Baseline health (good) then recent fatigue.
    for i in range(14, 7, -1):
        db_session.add(
            DailyHealth(
                day=today - timedelta(days=i),
                hrv=70,
                resting_hr=48,
                sleep_seconds=7 * 3600,
            )
        )
    for i in range(6, -1, -1):
        db_session.add(
            DailyHealth(
                day=today - timedelta(days=i),
                hrv=50,
                resting_hr=56,
                sleep_seconds=5 * 3600,
            )
        )

    # Two near-5Ks with clear improvement.
    db_session.add(
        Activity(
            sport="running",
            title="Old 5K",
            start_time=now - timedelta(days=12),
            duration_s=1260,
            distance_m=5000,
            avg_hr=165,
            avg_pace_s_per_km=252,
            source="csv",
        )
    )
    db_session.add(
        Activity(
            sport="running",
            title="New 5K",
            start_time=now - timedelta(days=3),
            duration_s=1180,
            distance_m=5020,
            avg_hr=168,
            avg_pace_s_per_km=235,
            source="csv",
        )
    )
    await db_session.commit()

    response = await auth_client.post("/api/v1/coaching/proposals/generate")
    assert response.status_code == 200, response.text
    titles = [item["title"].lower() for item in response.json()["items"]]
    assert any("fatigue" in t for t in titles)
    assert any("5k" in t for t in titles)

    # Still no plan mutations from generate.
    plans = (
        await db_session.execute(select(TrainingPlanSession))
    ).scalars().all()
    assert all(s.planned_distance_m and s.planned_distance_m >= 8000 for s in plans)


@pytest.mark.asyncio
async def test_accept_missing_proposal_404(auth_client: AsyncClient) -> None:
    response = await auth_client.post("/api/v1/coaching/proposals/99999/accept")
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_create_invalid_session_404(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    plan = await _seed_plan(db_session)
    response = await auth_client.post(
        "/api/v1/coaching/proposals",
        json={
            "training_plan_id": plan.id,
            "title": "Bad session",
            "summary": "x",
            "reason": "y",
            "evidence": [],
            "proposed_changes": [
                {
                    "session_id": 99999,
                    "before": {},
                    "after": {"planned_distance_m": 1},
                }
            ],
        },
    )
    assert response.status_code == 404
