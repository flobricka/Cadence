"""Activity list and detail endpoints."""

from datetime import datetime

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.deps import CurrentUser, DbSession
from app.models.activity import Activity
from app.schemas.activity import (
    ActivityDetail,
    ActivityListOut,
    ActivityStreamOut,
    ActivitySummary,
    RivalsOut,
)
from app.services.rivals import find_rivals

router = APIRouter(prefix="/activities", tags=["activities"])


@router.get("", response_model=ActivityListOut)
async def list_activities(
    db: DbSession,
    _user: CurrentUser,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    sport: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> ActivityListOut:
    filters = []
    if sport:
        filters.append(Activity.sport == sport)
    if date_from:
        filters.append(Activity.start_time >= date_from)
    if date_to:
        filters.append(Activity.start_time <= date_to)

    count_stmt = select(func.count()).select_from(Activity)
    list_stmt = select(Activity).order_by(Activity.start_time.desc())
    for f in filters:
        count_stmt = count_stmt.where(f)
        list_stmt = list_stmt.where(f)

    total = int((await db.execute(count_stmt)).scalar_one())
    list_stmt = list_stmt.offset((page - 1) * page_size).limit(page_size)
    rows = list((await db.execute(list_stmt)).scalars().all())
    return ActivityListOut(
        items=[ActivitySummary.model_validate(r) for r in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/{activity_id}", response_model=ActivityDetail)
async def get_activity(
    activity_id: int,
    db: DbSession,
    _user: CurrentUser,
) -> ActivityDetail:
    stmt = (
        select(Activity)
        .options(selectinload(Activity.stream))
        .where(Activity.id == activity_id)
    )
    activity = (await db.execute(stmt)).scalar_one_or_none()
    if activity is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Activity not found")
    detail = ActivityDetail.model_validate(activity)
    if activity.stream is not None:
        detail.stream = ActivityStreamOut.model_validate(activity.stream)
    return detail


@router.get("/{activity_id}/rivals", response_model=RivalsOut)
async def get_rivals(activity_id: int, db: DbSession, _user: CurrentUser) -> RivalsOut:
    activity = await db.get(Activity, activity_id)
    if activity is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Activity not found")
    rivals = await find_rivals(db, activity)
    return RivalsOut(
        last=ActivitySummary.model_validate(rivals.last) if rivals.last else None,
        best=ActivitySummary.model_validate(rivals.best) if rivals.best else None,
    )
