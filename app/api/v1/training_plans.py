"""Training plan endpoints: read, and move sessions between days."""

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.deps import CurrentUser, DbSession
from app.models.training_plan import TrainingPlan
from app.schemas.training_plan import SessionMovesIn, TrainingPlanListOut, TrainingPlanOut
from app.services.plan_moves import PlanMoveError, SessionMove, move_sessions

router = APIRouter(prefix="/training-plans", tags=["training-plans"])


@router.get("", response_model=TrainingPlanListOut)
async def list_training_plans(
    db: DbSession,
    _user: CurrentUser,
    status_filter: str | None = Query(None, alias="status"),
) -> TrainingPlanListOut:
    filters = []
    if status_filter:
        filters.append(TrainingPlan.status == status_filter)

    count_stmt = select(func.count()).select_from(TrainingPlan)
    list_stmt = (
        select(TrainingPlan)
        .options(selectinload(TrainingPlan.sessions))
        .order_by(TrainingPlan.start_date.desc().nullslast(), TrainingPlan.id.desc())
    )
    for f in filters:
        count_stmt = count_stmt.where(f)
        list_stmt = list_stmt.where(f)

    total = int((await db.execute(count_stmt)).scalar_one())
    rows = list((await db.execute(list_stmt)).scalars().unique().all())
    return TrainingPlanListOut(
        items=[TrainingPlanOut.model_validate(r) for r in rows],
        total=total,
    )


@router.get("/{plan_id}", response_model=TrainingPlanOut)
async def get_training_plan(
    plan_id: int,
    db: DbSession,
    _user: CurrentUser,
) -> TrainingPlanOut:
    stmt = (
        select(TrainingPlan)
        .options(selectinload(TrainingPlan.sessions))
        .where(TrainingPlan.id == plan_id)
    )
    plan = (await db.execute(stmt)).scalar_one_or_none()
    if plan is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Training plan not found",
        )
    return TrainingPlanOut.model_validate(plan)


@router.patch("/{plan_id}/sessions", response_model=TrainingPlanOut)
async def move_plan_sessions(
    plan_id: int,
    body: SessionMovesIn,
    db: DbSession,
    _user: CurrentUser,
) -> TrainingPlanOut:
    try:
        plan = await move_sessions(
            db,
            plan_id,
            [SessionMove(m.session_id, m.week_number, m.day_of_week) for m in body.moves],
        )
    except PlanMoveError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    await db.refresh(plan, attribute_names=["updated_at"])
    return TrainingPlanOut.model_validate(plan)
