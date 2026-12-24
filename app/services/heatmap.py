"""Annual training heatmap with streak analytics."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.activity import Activity
from app.services.parsing import sport_family


@dataclass
class DaySquare:
    day: date
    distance_m: float
    duration_s: float
    count: int
    elevation_m: float = 0.0


@dataclass
class HeatmapReport:
    year: int
    days: list[DaySquare]
    current_streak: int
    longest_streak: int
    quiet_weeks: int
    total_distance_m: float
    total_duration_s: float
    total_activities: int
    total_elevation_m: float = 0.0


def _activity_day(start: datetime) -> date:
    return start.astimezone().date() if start.tzinfo else start.date()


def compute_streaks(active_days: set[date], *, today: date | None = None) -> tuple[int, int]:
    if not active_days:
        return 0, 0

    ordered = sorted(active_days)
    longest = 1
    run = 1
    for prev, cur in zip(ordered, ordered[1:], strict=False):
        if cur == prev + timedelta(days=1):
            run += 1
            longest = max(longest, run)
        else:
            run = 1

    anchor = today or date.today()
    current = 0
    cursor = anchor
    # Allow streak to count yesterday if nothing today yet
    if cursor not in active_days and (cursor - timedelta(days=1)) in active_days:
        cursor = cursor - timedelta(days=1)
    while cursor in active_days:
        current += 1
        cursor -= timedelta(days=1)

    return current, longest


def count_quiet_weeks(active_days: set[date], year: int) -> int:
    """Weeks (Mon–Sun) intersecting the year with zero activities."""
    start = date(year, 1, 1)
    end = date(year, 12, 31)
    # Align to Monday of the week containing Jan 1
    week_start = start - timedelta(days=start.weekday())
    quiet = 0
    while week_start <= end:
        week_days = {week_start + timedelta(days=i) for i in range(7)}
        if any(d.year == year for d in week_days) and active_days.isdisjoint(week_days):
            quiet += 1
        week_start += timedelta(days=7)
    return quiet


async def build_heatmap(
    session: AsyncSession,
    year: int,
    *,
    today: date | None = None,
    sport: str | None = None,
) -> HeatmapReport:
    """Days of a year; `sport` keeps one family, such as "running" with trail runs."""
    year_start = datetime(year, 1, 1)
    year_end = datetime(year + 1, 1, 1)
    result = await session.execute(
        select(Activity).where(
            Activity.start_time >= year_start,
            Activity.start_time < year_end,
        )
    )
    activities = [
        a for a in result.scalars().all() if sport is None or sport_family(a.sport) == sport
    ]

    buckets: dict[date, DaySquare] = {}
    for activity in activities:
        day = _activity_day(activity.start_time)
        square = buckets.get(day)
        if square is None:
            square = DaySquare(day=day, distance_m=0.0, duration_s=0.0, count=0)
            buckets[day] = square
        square.distance_m += activity.distance_m or 0.0
        square.duration_s += activity.duration_s or 0.0
        square.elevation_m += activity.elevation_gain_m or 0.0
        square.count += 1

    # Fill full year grid (zeros for empty days) for frontend convenience
    days: list[DaySquare] = []
    cursor = date(year, 1, 1)
    end = date(year, 12, 31)
    while cursor <= end:
        empty = DaySquare(day=cursor, distance_m=0.0, duration_s=0.0, count=0)
        days.append(buckets.get(cursor, empty))
        cursor += timedelta(days=1)

    active_days = {d for d, s in buckets.items() if s.count > 0}
    current_streak, longest_streak = compute_streaks(active_days, today=today or date(year, 12, 31))
    # For current year, use real today for current streak
    if today is None and year == date.today().year:
        current_streak, longest_streak = compute_streaks(active_days, today=date.today())
    elif today is not None:
        current_streak, longest_streak = compute_streaks(active_days, today=today)

    return HeatmapReport(
        year=year,
        days=days,
        current_streak=current_streak,
        longest_streak=longest_streak,
        quiet_weeks=count_quiet_weeks(active_days, year),
        total_distance_m=sum(s.distance_m for s in buckets.values()),
        total_duration_s=sum(s.duration_s for s in buckets.values()),
        total_activities=sum(s.count for s in buckets.values()),
        total_elevation_m=sum(s.elevation_m for s in buckets.values()),
    )


# Silence unused import lint if defaultdict removed — keep helper available for tests
__all__ = ["DaySquare", "HeatmapReport", "build_heatmap", "compute_streaks", "count_quiet_weeks"]
