"""One-tap full JSON export."""

from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.deps import AppSettings, CurrentUser, DbSession
from app.models.activity import Activity
from app.models.daily_health import DailyHealth
from app.models.personal_record import PersonalRecord
from app.models.training_plan import TrainingPlan
from app.schemas.export import ExportOut
from app.services.user_settings import read_settings

router = APIRouter(prefix="/export", tags=["export"])


def _activity_dict(activity: Activity) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": activity.id,
        "garmin_activity_id": activity.garmin_activity_id,
        "sport": activity.sport,
        "title": activity.title,
        "start_time": activity.start_time.isoformat() if activity.start_time else None,
        "duration_s": activity.duration_s,
        "moving_time_s": activity.moving_time_s,
        "distance_m": activity.distance_m,
        "elevation_gain_m": activity.elevation_gain_m,
        "elevation_loss_m": activity.elevation_loss_m,
        "avg_hr": activity.avg_hr,
        "max_hr": activity.max_hr,
        "avg_cadence": activity.avg_cadence,
        "max_cadence": activity.max_cadence,
        "avg_pace_s_per_km": activity.avg_pace_s_per_km,
        "best_pace_s_per_km": activity.best_pace_s_per_km,
        "calories": activity.calories,
        "source": activity.source,
        "has_streams": activity.has_streams,
        "notes": activity.notes,
        "raw_summary": activity.raw_summary,
    }
    if activity.stream is not None:
        data["stream"] = {
            "splits": activity.stream.splits,
            "series": activity.stream.series,
            "sample_count": activity.stream.sample_count,
        }
    return data


@router.get("/json", response_model=ExportOut)
async def export_json(
    db: DbSession, app_settings: AppSettings, user: CurrentUser
) -> ExportOut:
    activities = list(
        (
            await db.execute(
                select(Activity)
                .options(selectinload(Activity.stream))
                .order_by(Activity.start_time.asc())
            )
        )
        .scalars()
        .all()
    )
    prs = list((await db.execute(select(PersonalRecord))).scalars().all())
    plans = list(
        (
            await db.execute(
                select(TrainingPlan).options(selectinload(TrainingPlan.sessions))
            )
        )
        .scalars()
        .all()
    )
    health = list((await db.execute(select(DailyHealth))).scalars().all())

    return ExportOut(
        exported_at=datetime.now(UTC).isoformat(),
        activities=[_activity_dict(a) for a in activities],
        personal_records=[
            {
                "id": p.id,
                "distance_label": p.distance_label,
                "distance_m": p.distance_m,
                "best_time_s": p.best_time_s,
                "best_pace_s_per_km": p.best_pace_s_per_km,
                "activity_id": p.activity_id,
                "achieved_at": p.achieved_at.isoformat() if p.achieved_at else None,
            }
            for p in prs
        ],
        training_plans=[
            {
                "id": plan.id,
                "name": plan.name,
                "description": plan.description,
                "start_date": plan.start_date.isoformat() if plan.start_date else None,
                "end_date": plan.end_date.isoformat() if plan.end_date else None,
                "status": plan.status,
                "sessions": [
                    {
                        "id": s.id,
                        "week_number": s.week_number,
                        "day_of_week": s.day_of_week,
                        "focus": s.focus,
                        "planned_distance_m": s.planned_distance_m,
                        "planned_duration_s": s.planned_duration_s,
                        "zones": s.zones,
                        "notes": s.notes,
                        "completed_activity_id": s.completed_activity_id,
                    }
                    for s in plan.sessions
                ],
            }
            for plan in plans
        ],
        daily_health=[
            {
                "id": h.id,
                "day": h.day.isoformat(),
                "resting_hr": h.resting_hr,
                "hrv": h.hrv,
                "sleep_seconds": h.sleep_seconds,
                "body_battery": h.body_battery,
                "vo2max": h.vo2max,
                "steps": h.steps,
                "stress": h.stress,
            }
            for h in health
        ],
        settings=(await read_settings(db, app_settings, user.id)).model_dump(mode="json"),
    )
