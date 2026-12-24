"""Move planned sessions to other days."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.training_plan import TrainingPlan


class PlanMoveError(Exception):
    def __init__(self, detail: str, *, status_code: int = 409) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


@dataclass(frozen=True)
class SessionMove:
    session_id: int
    week_number: int
    day_of_week: int


async def move_sessions(
    db: AsyncSession, plan_id: int, moves: Sequence[SessionMove]
) -> TrainingPlan:
    """Apply every move or none. Finished sessions stay where they were run."""
    stmt = (
        select(TrainingPlan)
        .options(selectinload(TrainingPlan.sessions))
        .where(TrainingPlan.id == plan_id)
    )
    plan = (await db.execute(stmt)).scalar_one_or_none()
    if plan is None:
        raise PlanMoveError("Training plan not found", status_code=404)

    sessions = {s.id: s for s in plan.sessions}
    last_week = max((s.week_number for s in plan.sessions), default=0)
    for move in moves:
        session = sessions.get(move.session_id)
        if session is None:
            raise PlanMoveError("That session is not in this plan any more", status_code=404)
        if session.completed_activity_id is not None:
            raise PlanMoveError("A session you have already run cannot be moved")
        if move.week_number > last_week:
            raise PlanMoveError(f"The plan ends in week {last_week}")

    for move in moves:
        session = sessions[move.session_id]
        session.week_number = move.week_number
        session.day_of_week = move.day_of_week
    await db.flush()
    return plan
