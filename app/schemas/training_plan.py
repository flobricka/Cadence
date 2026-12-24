"""Training plan schemas."""

from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, field_validator

from app.services.training_plan_order import sort_sessions


class TrainingPlanSessionOut(BaseModel):
    id: int
    week_number: int
    day_of_week: int | None
    focus: str | None
    planned_distance_m: float | None
    planned_duration_s: float | None
    zones: str | None
    notes: str | None
    completed_activity_id: int | None
    garmin_workout_id: str | None = None
    garmin_scheduled_date: date | None = None
    garmin_pushed_at: datetime | None = None
    garmin_push_error: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class TrainingPlanOut(BaseModel):
    id: int
    name: str
    description: str | None
    start_date: date | None
    end_date: date | None
    status: str
    created_at: datetime
    updated_at: datetime
    sessions: list[TrainingPlanSessionOut] = []

    model_config = {"from_attributes": True}

    @field_validator("sessions", mode="before")
    @classmethod
    def order_sessions_mon_to_sun(cls, value: Any) -> Any:
        if value is None:
            return []
        return sort_sessions(list(value))


class TrainingPlanListOut(BaseModel):
    items: list[TrainingPlanOut]
    total: int
