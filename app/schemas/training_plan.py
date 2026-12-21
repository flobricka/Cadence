"""Training plan schemas."""

from datetime import date, datetime

from pydantic import BaseModel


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


class TrainingPlanListOut(BaseModel):
    items: list[TrainingPlanOut]
    total: int
