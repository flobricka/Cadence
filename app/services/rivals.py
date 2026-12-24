"""Earlier activities worth racing a run against."""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.activity import Activity
from app.services.parsing import sport_family

# Two runs are comparable when their distances are within 5%, or 250 m if that is more.
RELATIVE_TOLERANCE = 0.05
ABSOLUTE_TOLERANCE_M = 250.0


@dataclass
class Rivals:
    last: Activity | None
    best: Activity | None


async def find_rivals(db: AsyncSession, activity: Activity) -> Rivals:
    """The latest and the fastest earlier activity over about the same distance."""
    if not activity.distance_m:
        return Rivals(last=None, best=None)
    tolerance = max(ABSOLUTE_TOLERANCE_M, activity.distance_m * RELATIVE_TOLERANCE)
    stmt = (
        select(Activity)
        .where(
            Activity.id != activity.id,
            Activity.start_time < activity.start_time,
            Activity.has_streams.is_(True),
            Activity.duration_s > 0,
            Activity.distance_m.between(
                activity.distance_m - tolerance, activity.distance_m + tolerance
            ),
        )
        .order_by(Activity.start_time.desc())
    )
    family = sport_family(activity.sport)
    earlier = [
        a for a in (await db.execute(stmt)).scalars().all() if sport_family(a.sport) == family
    ]
    if not earlier:
        return Rivals(last=None, best=None)
    best = min(earlier, key=lambda a: (a.duration_s or 0.0) / (a.distance_m or 1.0))
    return Rivals(last=earlier[0], best=best)
