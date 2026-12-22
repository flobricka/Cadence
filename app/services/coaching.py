"""Deterministic local coaching analyzer and proposal apply/undo helpers.

Invariant: generating or creating a proposal never mutates training_plans or
training_plan_sessions. Only accept() applies changes, after snapshotting.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.activity import Activity
from app.models.ai_proposal import AiProposal
from app.models.daily_health import DailyHealth
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from app.models.user import User
from app.schemas.coaching import (
    SESSION_EDITABLE_FIELDS,
    AiProposalCreate,
    ProposedSessionChange,
)
from app.services.parsing import is_running_sport

VOLUME_JUMP_THRESHOLD = 0.20
FATIGUE_HRV_DROP = 0.15
FATIGUE_RHR_RISE = 0.08
FATIGUE_SLEEP_DROP = 0.12
FIVE_K_DISTANCE_TOLERANCE_M = 400.0
FIVE_K_TARGET_M = 5000.0


class CoachingError(Exception):
    def __init__(self, detail: str, status_code: int = 400) -> None:
        self.detail = detail
        self.status_code = status_code
        super().__init__(detail)


def _utcnow() -> datetime:
    return datetime.now(UTC)


def session_snapshot(session: TrainingPlanSession) -> dict[str, Any]:
    return {
        "id": session.id,
        "plan_id": session.plan_id,
        "week_number": session.week_number,
        "day_of_week": session.day_of_week,
        "focus": session.focus,
        "planned_distance_m": session.planned_distance_m,
        "planned_duration_s": session.planned_duration_s,
        "zones": session.zones,
        "notes": session.notes,
        "completed_activity_id": session.completed_activity_id,
    }


def apply_fields(session: TrainingPlanSession, fields: dict[str, Any]) -> None:
    for key in SESSION_EDITABLE_FIELDS:
        if key in fields:
            setattr(session, key, fields[key])


async def get_proposal_for_user(
    db: AsyncSession,
    proposal_id: int,
    user: User,
) -> AiProposal:
    proposal = await db.get(AiProposal, proposal_id)
    if proposal is None or proposal.user_id != user.id:
        raise CoachingError("Proposal not found", status_code=404)
    return proposal


async def create_proposal(
    db: AsyncSession,
    user: User,
    body: AiProposalCreate,
) -> AiProposal:
    if body.training_plan_id is not None:
        plan = await db.get(TrainingPlan, body.training_plan_id)
        if plan is None:
            raise CoachingError("Training plan not found", status_code=404)

    changes = [c.model_dump() for c in body.proposed_changes]
    await _validate_proposed_changes(db, changes)

    proposal = AiProposal(
        user_id=user.id,
        training_plan_id=body.training_plan_id,
        status="pending",
        title=body.title,
        summary=body.summary,
        reason=body.reason,
        evidence=list(body.evidence),
        proposed_changes=changes,
        previous_snapshot=None,
        rejection_note=None,
    )
    db.add(proposal)
    await db.flush()
    await db.refresh(proposal)
    return proposal


async def _validate_proposed_changes(
    db: AsyncSession,
    changes: list[dict[str, Any]],
) -> list[TrainingPlanSession]:
    sessions: list[TrainingPlanSession] = []
    for change in changes:
        session_id = change.get("session_id")
        if not isinstance(session_id, int):
            raise CoachingError("proposed_changes require integer session_id")
        session = await db.get(TrainingPlanSession, session_id)
        if session is None:
            raise CoachingError(f"Session {session_id} not found", status_code=404)
        sessions.append(session)
    return sessions


async def accept_proposal(db: AsyncSession, user: User, proposal_id: int) -> AiProposal:
    proposal = await get_proposal_for_user(db, proposal_id, user)
    if proposal.status != "pending":
        raise CoachingError(
            f"Cannot accept proposal in status '{proposal.status}'",
            status_code=409,
        )

    changes = list(proposal.proposed_changes or [])
    sessions = await _validate_proposed_changes(db, changes)
    by_id = {s.id: s for s in sessions}

    # Snapshot first — undo must restore exactly this state.
    snapshot_sessions = [session_snapshot(s) for s in sessions]
    proposal.previous_snapshot = {"sessions": snapshot_sessions}

    for change in changes:
        session = by_id[int(change["session_id"])]
        after = change.get("after") or {}
        if not isinstance(after, dict):
            raise CoachingError("proposed_changes.after must be an object")
        apply_fields(session, after)

    proposal.status = "accepted"
    proposal.reviewed_at = _utcnow()
    await db.flush()
    await db.refresh(proposal)
    return proposal


async def reject_proposal(
    db: AsyncSession,
    user: User,
    proposal_id: int,
    rejection_note: str | None = None,
) -> AiProposal:
    proposal = await get_proposal_for_user(db, proposal_id, user)
    if proposal.status != "pending":
        raise CoachingError(
            f"Cannot reject proposal in status '{proposal.status}'",
            status_code=409,
        )
    proposal.status = "rejected"
    proposal.rejection_note = rejection_note
    proposal.reviewed_at = _utcnow()
    await db.flush()
    await db.refresh(proposal)
    return proposal


async def undo_proposal(db: AsyncSession, user: User, proposal_id: int) -> AiProposal:
    proposal = await get_proposal_for_user(db, proposal_id, user)
    if proposal.status != "accepted":
        raise CoachingError(
            f"Cannot undo proposal in status '{proposal.status}'",
            status_code=409,
        )
    snapshot = proposal.previous_snapshot
    if not isinstance(snapshot, dict) or "sessions" not in snapshot:
        raise CoachingError("Proposal has no previous_snapshot to restore", status_code=409)

    for row in snapshot["sessions"]:
        if not isinstance(row, dict) or "id" not in row:
            raise CoachingError("Invalid previous_snapshot payload", status_code=409)
        session = await db.get(TrainingPlanSession, int(row["id"]))
        if session is None:
            raise CoachingError(
                f"Session {row['id']} missing; cannot undo",
                status_code=409,
            )
        restore = {k: row.get(k) for k in SESSION_EDITABLE_FIELDS if k in row}
        apply_fields(session, restore)

    proposal.status = "undone"
    proposal.undone_at = _utcnow()
    await db.flush()
    await db.refresh(proposal)
    return proposal


def _week_volume_m(activities: list[Activity], start: datetime, end: datetime) -> float:
    total = 0.0
    for act in activities:
        if act.start_time is None:
            continue
        ts = act.start_time if act.start_time.tzinfo else act.start_time.replace(tzinfo=UTC)
        if start <= ts < end and act.distance_m:
            total += float(act.distance_m)
    return total


def _is_running(activity: Activity) -> bool:
    return is_running_sport(activity.sport)


def _near_5k(activity: Activity) -> bool:
    if activity.distance_m is None:
        return False
    return abs(float(activity.distance_m) - FIVE_K_TARGET_M) <= FIVE_K_DISTANCE_TOLERANCE_M


async def _active_plan(db: AsyncSession) -> TrainingPlan | None:
    stmt = (
        select(TrainingPlan)
        .options(selectinload(TrainingPlan.sessions))
        .where(TrainingPlan.status == "active")
        .order_by(TrainingPlan.start_date.desc().nullslast(), TrainingPlan.id.desc())
        .limit(1)
    )
    return (await db.execute(stmt)).scalars().unique().first()


async def generate_proposals(db: AsyncSession, user: User) -> list[AiProposal]:
    """Analyze recent activities + health + plan; create pending proposals only."""
    now = _utcnow()
    lookback_start = now - timedelta(days=28)

    activities = list(
        (
            await db.execute(
                select(Activity)
                .where(Activity.start_time >= lookback_start)
                .order_by(Activity.start_time.desc())
            )
        )
        .scalars()
        .all()
    )
    health_rows = list(
        (
            await db.execute(
                select(DailyHealth)
                .where(DailyHealth.day >= (now.date() - timedelta(days=28)))
                .order_by(DailyHealth.day.desc())
            )
        )
        .scalars()
        .all()
    )
    plan = await _active_plan(db)
    created: list[AiProposal] = []

    volume = _detect_volume_jump(user, plan, activities, now)
    if volume is not None:
        created.append(volume)
        db.add(volume)

    missed = _detect_missed_sessions(user, plan, now)
    if missed is not None:
        created.append(missed)
        db.add(missed)

    fivek = _detect_5k_progression(user, plan, activities)
    if fivek is not None:
        created.append(fivek)
        db.add(fivek)

    fatigue = _detect_fatigue(user, plan, health_rows, activities, now)
    if fatigue is not None:
        created.append(fatigue)
        db.add(fatigue)

    if created:
        await db.flush()
        for proposal in created:
            await db.refresh(proposal)
    return created


def _detect_volume_jump(
    user: User,
    plan: TrainingPlan | None,
    activities: list[Activity],
    now: datetime,
) -> AiProposal | None:
    this_week_start = now - timedelta(days=7)
    prior_week_start = now - timedelta(days=14)
    current = _week_volume_m(activities, this_week_start, now)
    prior = _week_volume_m(activities, prior_week_start, this_week_start)
    if prior <= 0 or current <= 0:
        return None
    delta = (current - prior) / prior
    if delta <= VOLUME_JUMP_THRESHOLD:
        return None

    target_session = _next_incomplete_session(plan)
    changes: list[dict[str, Any]] = []
    if target_session is not None and target_session.planned_distance_m:
        reduced = round(float(target_session.planned_distance_m) * 0.85, 1)
        before = {
            "planned_distance_m": target_session.planned_distance_m,
            "focus": target_session.focus,
            "zones": target_session.zones,
        }
        after = {
            "planned_distance_m": reduced,
            "focus": "Easy recovery (volume control)",
            "zones": "Z1–Z2",
        }
        changes.append(
            ProposedSessionChange(
                session_id=target_session.id,
                before=before,
                after=after,
            ).model_dump()
        )

    activity_ids = [
        a.id
        for a in activities
        if a.start_time
        and (a.start_time if a.start_time.tzinfo else a.start_time.replace(tzinfo=UTC))
        >= this_week_start
        and a.distance_m
    ][:8]

    evidence: list[dict[str, Any]] = [
        {
            "type": "weekly_volume_delta",
            "label": "Weekly volume jump",
            "value": round(delta, 3),
            "detail": (
                f"Last 7 days {current / 1000:.1f} km vs prior 7 days "
                f"{prior / 1000:.1f} km ({delta * 100:.0f}% increase)"
            ),
        },
        *[
            {
                "type": "activity_id",
                "label": f"Activity {aid}",
                "activity_id": aid,
                "detail": "Counted toward recent weekly volume",
            }
            for aid in activity_ids
        ],
    ]

    return AiProposal(
        user_id=user.id,
        training_plan_id=plan.id if plan else None,
        status="pending",
        title="Temper the volume spike",
        summary=(
            f"Recent weekly volume is up {delta * 100:.0f}% versus the prior week. "
            "Ease the next key session to protect recovery."
        ),
        reason=(
            "A sudden >20% weekly volume jump raises injury and fatigue risk. "
            "Hold intensity and trim planned distance until load stabilizes."
        ),
        evidence=evidence,
        proposed_changes=changes,
    )


def _detect_missed_sessions(
    user: User,
    plan: TrainingPlan | None,
    now: datetime,
) -> AiProposal | None:
    if plan is None or not plan.sessions or plan.start_date is None:
        return None

    missed: list[TrainingPlanSession] = []
    for session in plan.sessions:
        if session.completed_activity_id is not None:
            continue
        if session.day_of_week is None:
            continue
        # Approximate scheduled date from plan start + week/day offsets.
        # day_of_week: 0=Mon … 6=Sun (matches frontend dayName).
        scheduled = plan.start_date + timedelta(
            days=(session.week_number - 1) * 7 + int(session.day_of_week)
        )
        if scheduled < now.date() - timedelta(days=1):
            missed.append(session)

    if len(missed) < 2:
        return None

    target = missed[0]
    before = {
        "planned_distance_m": target.planned_distance_m,
        "focus": target.focus,
        "zones": target.zones,
        "notes": target.notes,
    }
    after = {
        "planned_distance_m": target.planned_distance_m,
        "focus": "Catch-up easy (missed sessions)",
        "zones": "Z2",
        "notes": "Reschedule missed work as easy aerobic; do not stack intensity.",
    }
    evidence = [
        {
            "type": "missed_session",
            "label": f"Missed session {s.id}",
            "value": s.id,
            "detail": (
                f"Week {s.week_number} · {s.focus or 'session'} still incomplete"
            ),
        }
        for s in missed[:6]
    ]
    return AiProposal(
        user_id=user.id,
        training_plan_id=plan.id,
        status="pending",
        title="Reschedule missed sessions",
        summary=(
            f"{len(missed)} planned sessions are still incomplete past their "
            "scheduled window. Soften the next catch-up day."
        ),
        reason=(
            "Stacking missed quality work creates a volume/intensity pile-up. "
            "Convert the next incomplete session to easy aerobic catch-up."
        ),
        evidence=evidence,
        proposed_changes=[
            ProposedSessionChange(
                session_id=target.id,
                before=before,
                after=after,
            ).model_dump()
        ],
    )


def _detect_5k_progression(
    user: User,
    plan: TrainingPlan | None,
    activities: list[Activity],
) -> AiProposal | None:
    fiveks = [
        a
        for a in activities
        if _is_running(a) and _near_5k(a) and a.duration_s and a.duration_s > 0
    ]
    if len(fiveks) < 2:
        return None

    # Newest first from the query; compare most recent vs previous.
    recent, prior = fiveks[0], fiveks[1]
    if float(recent.duration_s or 0) >= float(prior.duration_s or 0):
        return None
    improvement_s = float(prior.duration_s or 0) - float(recent.duration_s or 0)
    if improvement_s < 10:
        return None

    target = _next_incomplete_session(plan, prefer_quality=True)
    changes: list[dict[str, Any]] = []
    if target is not None:
        before = {
            "focus": target.focus,
            "zones": target.zones,
            "planned_distance_m": target.planned_distance_m,
        }
        after = {
            "focus": "5K race-pace strides",
            "zones": "Z3–Z4",
            "planned_distance_m": target.planned_distance_m,
        }
        changes.append(
            ProposedSessionChange(
                session_id=target.id,
                before=before,
                after=after,
            ).model_dump()
        )

    evidence = [
        {
            "type": "activity_id",
            "label": "Recent 5K",
            "activity_id": recent.id,
            "value": round(float(recent.duration_s or 0), 1),
            "detail": f"Latest near-5K in {float(recent.duration_s or 0):.0f}s",
        },
        {
            "type": "activity_id",
            "label": "Prior 5K",
            "activity_id": prior.id,
            "value": round(float(prior.duration_s or 0), 1),
            "detail": f"Previous near-5K in {float(prior.duration_s or 0):.0f}s",
        },
        {
            "type": "benchmark_delta",
            "label": "5K time improvement",
            "value": round(improvement_s, 1),
            "detail": f"Improved by {improvement_s:.0f}s between recent efforts",
        },
    ]
    return AiProposal(
        user_id=user.id,
        training_plan_id=plan.id if plan else None,
        status="pending",
        title="Lean into 5K progression",
        summary=(
            f"Near-5K efforts improved by {improvement_s:.0f}s. "
            "Add a short race-pace focus to the next quality session."
        ),
        reason=(
            "Strong 5K benchmark progression suggests readiness for a controlled "
            "dose of race-pace work without raising total volume."
        ),
        evidence=evidence,
        proposed_changes=changes,
    )


def _mean(values: list[float]) -> float | None:
    if not values:
        return None
    return sum(values) / len(values)


def _detect_fatigue(
    user: User,
    plan: TrainingPlan | None,
    health_rows: list[DailyHealth],
    activities: list[Activity],
    now: datetime,
) -> AiProposal | None:
    if len(health_rows) < 6:
        return None

    recent_cut = now.date() - timedelta(days=7)
    recent = [h for h in health_rows if h.day >= recent_cut]
    baseline = [h for h in health_rows if h.day < recent_cut]
    if len(recent) < 3 or len(baseline) < 3:
        return None

    signals: list[dict[str, Any]] = []

    recent_hrv = _mean([float(h.hrv) for h in recent if h.hrv is not None])
    base_hrv = _mean([float(h.hrv) for h in baseline if h.hrv is not None])
    if recent_hrv is not None and base_hrv and recent_hrv < base_hrv * (1 - FATIGUE_HRV_DROP):
        signals.append(
            {
                "type": "hrv_trend",
                "label": "HRV down",
                "value": round((recent_hrv - base_hrv) / base_hrv, 3),
                "detail": (
                    f"7d HRV {recent_hrv:.0f} vs prior {base_hrv:.0f} "
                    f"({(recent_hrv - base_hrv) / base_hrv * 100:.0f}%)"
                ),
                "day": str(recent[0].day),
            }
        )

    recent_rhr = _mean([float(h.resting_hr) for h in recent if h.resting_hr is not None])
    base_rhr = _mean([float(h.resting_hr) for h in baseline if h.resting_hr is not None])
    if recent_rhr is not None and base_rhr and recent_rhr > base_rhr * (1 + FATIGUE_RHR_RISE):
        signals.append(
            {
                "type": "rhr_trend",
                "label": "Resting HR up",
                "value": round((recent_rhr - base_rhr) / base_rhr, 3),
                "detail": (
                    f"7d RHR {recent_rhr:.0f} vs prior {base_rhr:.0f} "
                    f"(+{(recent_rhr - base_rhr) / base_rhr * 100:.0f}%)"
                ),
                "day": str(recent[0].day),
            }
        )

    recent_sleep = _mean(
        [float(h.sleep_seconds) for h in recent if h.sleep_seconds is not None]
    )
    base_sleep = _mean(
        [float(h.sleep_seconds) for h in baseline if h.sleep_seconds is not None]
    )
    if (
        recent_sleep is not None
        and base_sleep
        and recent_sleep < base_sleep * (1 - FATIGUE_SLEEP_DROP)
    ):
        signals.append(
            {
                "type": "sleep_trend",
                "label": "Sleep down",
                "value": round((recent_sleep - base_sleep) / base_sleep, 3),
                "detail": (
                    f"7d sleep {recent_sleep / 3600:.1f}h vs prior "
                    f"{base_sleep / 3600:.1f}h"
                ),
                "day": str(recent[0].day),
            }
        )

    # Optional aerobic efficiency check: slower pace at similar/higher HR.
    recent_runs = [
        a
        for a in activities
        if _is_running(a)
        and a.avg_hr
        and a.avg_pace_s_per_km
        and a.start_time
        and (a.start_time if a.start_time.tzinfo else a.start_time.replace(tzinfo=UTC))
        >= now - timedelta(days=7)
    ]
    prior_runs = [
        a
        for a in activities
        if _is_running(a)
        and a.avg_hr
        and a.avg_pace_s_per_km
        and a.start_time
        and prior_week_start(now)
        <= (a.start_time if a.start_time.tzinfo else a.start_time.replace(tzinfo=UTC))
        < now - timedelta(days=7)
    ]
    r_eff = _mean(
        [float(a.avg_pace_s_per_km or 0) / float(a.avg_hr or 1) for a in recent_runs]
    )
    p_eff = _mean(
        [float(a.avg_pace_s_per_km or 0) / float(a.avg_hr or 1) for a in prior_runs]
    )
    if r_eff is not None and p_eff and r_eff > p_eff * 1.08:
        signals.append(
            {
                "type": "aerobic_efficiency_trend",
                "label": "Aerobic efficiency worse",
                "value": round((r_eff - p_eff) / p_eff, 3),
                "detail": "Pace-per-beat worsened >8% week over week",
                "activity_id": recent_runs[0].id if recent_runs else None,
            }
        )

    if len(signals) < 2:
        return None

    target = _next_incomplete_session(plan)
    changes: list[dict[str, Any]] = []
    if target is not None:
        before = {
            "planned_distance_m": target.planned_distance_m,
            "focus": target.focus,
            "zones": target.zones,
        }
        reduced = (
            round(float(target.planned_distance_m) * 0.8, 1)
            if target.planned_distance_m
            else None
        )
        after = {
            "planned_distance_m": reduced if reduced is not None else target.planned_distance_m,
            "focus": "Recovery / fatigue management",
            "zones": "Z1–Z2",
        }
        changes.append(
            ProposedSessionChange(
                session_id=target.id,
                before=before,
                after=after,
            ).model_dump()
        )

    return AiProposal(
        user_id=user.id,
        training_plan_id=plan.id if plan else None,
        status="pending",
        title="Dial back for elevated fatigue",
        summary=(
            "Recovery markers (HRV, sleep, RHR, and/or aerobic efficiency) point "
            "to accumulated fatigue. Soften the next session."
        ),
        reason=(
            "Multiple fatigue signals fired together. Protect adaptation with "
            "lower intensity and modest volume before resuming quality work."
        ),
        evidence=signals,
        proposed_changes=changes,
    )


def prior_week_start(now: datetime) -> datetime:
    return now - timedelta(days=14)


def _next_incomplete_session(
    plan: TrainingPlan | None,
    *,
    prefer_quality: bool = False,
) -> TrainingPlanSession | None:
    if plan is None or not plan.sessions:
        return None
    incomplete = [s for s in plan.sessions if s.completed_activity_id is None]
    if not incomplete:
        return None
    def _sort_key(session: TrainingPlanSession) -> tuple[int, int]:
        return (session.week_number, session.day_of_week or 0)

    if prefer_quality:
        quality = [
            s
            for s in incomplete
            if s.zones
            and any(z in (s.zones or "").upper() for z in ("Z3", "Z4", "Z5"))
        ]
        if quality:
            chosen: TrainingPlanSession = min(quality, key=_sort_key)
            return chosen
    chosen_fallback: TrainingPlanSession = min(incomplete, key=_sort_key)
    return chosen_fallback


# Re-export for type checkers / tests
__all__ = [
    "CoachingError",
    "accept_proposal",
    "create_proposal",
    "generate_proposals",
    "get_proposal_for_user",
    "reject_proposal",
    "session_snapshot",
    "undo_proposal",
]
