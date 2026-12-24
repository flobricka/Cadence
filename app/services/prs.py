"""Personal records & best-efforts engine."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.models.activity import Activity
from app.services.parsing import is_running_sport
from app.services.user_settings import race_goals

# Standard race distances in meters (with matching tolerance)
STANDARD_DISTANCES: dict[str, tuple[float, float]] = {
    "5K": (5000.0, 150.0),
    "10K": (10000.0, 250.0),
    "Half Marathon": (21097.5, 400.0),
}


@dataclass
class EffortRecord:
    label: str
    distance_m: float | None
    best_time_s: float | None
    best_pace_s_per_km: float | None
    activity_id: int | None
    achieved_at: datetime | None
    target_time_s: float | None = None
    time_gap_s: float | None = None
    pace_gap_s_per_km: float | None = None
    race_date: date | None = None


@dataclass
class PRReport:
    efforts: list[EffortRecord]
    longest_run: EffortRecord
    biggest_climb: EffortRecord
    targets: dict[str, int]


def _pace(distance_m: float | None, time_s: float | None) -> float | None:
    if not distance_m or distance_m <= 0 or not time_s:
        return None
    return time_s / (distance_m / 1000.0)


def _matches_distance(activity_distance: float | None, target: float, tol: float) -> bool:
    if activity_distance is None:
        return False
    return abs(activity_distance - target) <= tol


async def compute_prs(
    session: AsyncSession,
    settings: Settings | None = None,
) -> PRReport:
    cfg = settings or get_settings()
    result = await session.execute(
        select(Activity).where(Activity.distance_m.is_not(None)).order_by(Activity.start_time.asc())
    )
    # Race lanes / running KPIs must ignore cycling, swimming, hiking, etc.
    # Filter at read time so pre-fix imported non-running rows cannot skew PRs.
    activities = [a for a in result.scalars().all() if is_running_sport(a.sport)]

    efforts: list[EffortRecord] = []
    goals = await race_goals(session, cfg)
    race_dates = {str(label): goal.race_date for label, goal in goals.items()}
    targets = {str(label): goal.target_time_s for label, goal in goals.items()}

    for label, (distance_m, tol) in STANDARD_DISTANCES.items():
        candidates = [
            a
            for a in activities
            if _matches_distance(a.distance_m, distance_m, tol) and a.duration_s
        ]
        best = min(candidates, key=lambda a: a.duration_s or float("inf"), default=None)
        target = targets[label]
        best_time = best.duration_s if best else None
        pace = _pace(best.distance_m if best else distance_m, best_time)
        target_pace = target / (distance_m / 1000.0)
        efforts.append(
            EffortRecord(
                label=label,
                distance_m=best.distance_m if best else distance_m,
                best_time_s=best_time,
                best_pace_s_per_km=pace,
                activity_id=best.id if best else None,
                achieved_at=best.start_time if best else None,
                target_time_s=target,
                time_gap_s=(best_time - target) if best_time is not None else None,
                pace_gap_s_per_km=(pace - target_pace) if pace is not None else None,
                race_date=race_dates[label],
            )
        )

    longest = max(
        (a for a in activities if a.distance_m),
        key=lambda a: a.distance_m or 0.0,
        default=None,
    )
    climb = max(
        (a for a in activities if a.elevation_gain_m),
        key=lambda a: a.elevation_gain_m or 0.0,
        default=None,
    )

    longest_run = EffortRecord(
        label="Longest Run",
        distance_m=longest.distance_m if longest else None,
        best_time_s=longest.duration_s if longest else None,
        best_pace_s_per_km=_pace(
            longest.distance_m if longest else None,
            longest.duration_s if longest else None,
        ),
        activity_id=longest.id if longest else None,
        achieved_at=longest.start_time if longest else None,
    )
    biggest_climb = EffortRecord(
        label="Biggest Climb",
        distance_m=climb.distance_m if climb else None,
        best_time_s=climb.elevation_gain_m if climb else None,
        best_pace_s_per_km=None,
        activity_id=climb.id if climb else None,
        achieved_at=climb.start_time if climb else None,
    )

    return PRReport(
        efforts=efforts,
        longest_run=longest_run,
        biggest_climb=biggest_climb,
        targets=targets,
    )
