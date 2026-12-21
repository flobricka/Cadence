"""Dashboard aggregate endpoints (full-archive summaries)."""

from datetime import date

from fastapi import APIRouter, Query

from app.deps import CurrentUser, DbSession
from app.schemas.dashboard import (
    DashboardArchiveOut,
    MonthlySportKmOut,
    RidgelineYearOut,
)
from app.services.dashboard_archive import build_dashboard_archive

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get("/archive", response_model=DashboardArchiveOut)
async def dashboard_archive(
    db: DbSession,
    _user: CurrentUser,
    year_from: int = Query(2017, ge=2000, le=2100),
    year_to: int | None = Query(None, ge=2000, le=2100),
    sport: str | None = Query(None),
) -> DashboardArchiveOut:
    resolved_to = year_to if year_to is not None else date.today().year
    report = await build_dashboard_archive(
        db,
        year_from=year_from,
        year_to=resolved_to,
        sport=sport,
    )
    return DashboardArchiveOut(
        total_distance_m=report.total_distance_m,
        total_activities=report.total_activities,
        first_year=report.first_year,
        year_from=report.year_from,
        year_to=report.year_to,
        ridgeline=[
            RidgelineYearOut(year=row.year, months=row.months) for row in report.ridgeline
        ],
        monthly_by_sport=[
            MonthlySportKmOut.model_validate(row, from_attributes=True)
            for row in report.monthly_by_sport
        ],
    )
