"""Full-archive dashboard aggregates (not capped by activity list pagination)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.activity import Activity


@dataclass(frozen=True)
class RidgelineYear:
    year: int
    months: list[float]


@dataclass(frozen=True)
class MonthlySportKm:
    year: int
    month: int
    label: str
    running: float
    cycling: float
    other: float


@dataclass(frozen=True)
class DashboardArchive:
    total_distance_m: float
    total_activities: int
    first_year: int | None
    year_from: int
    year_to: int
    ridgeline: list[RidgelineYear]
    monthly_by_sport: list[MonthlySportKm]


def _sport_bucket(sport: str) -> str:
    normalized = sport.lower()
    if "cycl" in normalized or "bike" in normalized:
        return "cycling"
    if any(token in normalized for token in ("run", "trail", "treadmill")):
        return "running"
    return "other"


def _archive_predicates(
    *,
    year_from: int,
    year_to: int,
    sport: str | None,
) -> list[Any]:
    start = datetime(year_from, 1, 1, tzinfo=UTC)
    end = datetime(year_to + 1, 1, 1, tzinfo=UTC)
    predicates: list[Any] = [
        Activity.start_time >= start,
        Activity.start_time < end,
    ]
    if sport:
        predicates.append(Activity.sport == sport)
    return predicates


async def build_dashboard_archive(
    db: AsyncSession,
    *,
    year_from: int,
    year_to: int,
    sport: str | None = None,
) -> DashboardArchive:
    if year_to < year_from:
        year_from, year_to = year_to, year_from

    predicates = _archive_predicates(year_from=year_from, year_to=year_to, sport=sport)

    totals_stmt = select(
        func.coalesce(func.sum(Activity.distance_m), 0.0),
        func.count(Activity.id),
        func.min(Activity.start_time),
    )
    for predicate in predicates:
        totals_stmt = totals_stmt.where(predicate)
    total_distance_m, total_activities, earliest = (await db.execute(totals_stmt)).one()
    first_year = earliest.astimezone(UTC).year if earliest is not None else None

    # Pull only the columns needed for bucketing — full archive, no page cap.
    rows_stmt = select(Activity.start_time, Activity.distance_m, Activity.sport)
    for predicate in predicates:
        rows_stmt = rows_stmt.where(predicate)
    rows = list((await db.execute(rows_stmt)).all())

    monthly_km: dict[tuple[int, int], float] = {}
    monthly_sport: dict[tuple[int, int], dict[str, float]] = {}
    for start_time, distance_m, activity_sport in rows:
        if start_time is None:
            continue
        when = start_time.astimezone(UTC) if start_time.tzinfo else start_time.replace(tzinfo=UTC)
        key = (when.year, when.month)
        km = float(distance_m or 0.0) / 1000.0
        monthly_km[key] = monthly_km.get(key, 0.0) + km
        sport_row = monthly_sport.get(key)
        if sport_row is None:
            sport_row = {"running": 0.0, "cycling": 0.0, "other": 0.0}
            monthly_sport[key] = sport_row
        sport_row[_sport_bucket(str(activity_sport or ""))] += km

    ridgeline: list[RidgelineYear] = []
    monthly_by_sport: list[MonthlySportKm] = []
    for year in range(year_from, year_to + 1):
        months = [monthly_km.get((year, month), 0.0) for month in range(1, 13)]
        ridgeline.append(RidgelineYear(year=year, months=months))
        for month in range(1, 13):
            buckets = monthly_sport.get(
                (year, month),
                {"running": 0.0, "cycling": 0.0, "other": 0.0},
            )
            monthly_by_sport.append(
                MonthlySportKm(
                    year=year,
                    month=month,
                    label=f"{year}-{month:02d}",
                    running=buckets["running"],
                    cycling=buckets["cycling"],
                    other=buckets["other"],
                )
            )

    return DashboardArchive(
        total_distance_m=float(total_distance_m or 0.0),
        total_activities=int(total_activities or 0),
        first_year=first_year,
        year_from=year_from,
        year_to=year_to,
        ridgeline=ridgeline,
        monthly_by_sport=monthly_by_sport,
    )
