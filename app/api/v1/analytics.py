"""Analytics endpoints (annual heatmap)."""

from datetime import date
from typing import Literal

from fastapi import APIRouter, Query

from app.deps import CurrentUser, DbSession
from app.schemas.analytics import DaySquareOut, HeatmapOut
from app.services.heatmap import build_heatmap

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/heatmap", response_model=HeatmapOut)
async def annual_heatmap(
    db: DbSession,
    _user: CurrentUser,
    year: int = Query(..., ge=2000, le=2100),
    sport: Literal["running", "cycling"] | None = None,
) -> HeatmapOut:
    today = date.today() if year == date.today().year else date(year, 12, 31)
    report = await build_heatmap(db, year, today=today, sport=sport)
    return HeatmapOut(
        year=report.year,
        days=[DaySquareOut.model_validate(d, from_attributes=True) for d in report.days],
        current_streak=report.current_streak,
        longest_streak=report.longest_streak,
        quiet_weeks=report.quiet_weeks,
        total_distance_m=report.total_distance_m,
        total_duration_s=report.total_duration_s,
        total_activities=report.total_activities,
        total_elevation_m=report.total_elevation_m,
    )
