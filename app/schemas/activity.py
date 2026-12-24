"""Activity schemas."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class ActivitySummary(BaseModel):
    id: int
    garmin_activity_id: str | None
    sport: str
    title: str | None
    start_time: datetime
    duration_s: float | None
    moving_time_s: float | None
    distance_m: float | None
    elevation_gain_m: float | None
    avg_hr: float | None
    max_hr: float | None
    avg_pace_s_per_km: float | None
    calories: float | None
    source: str
    has_streams: bool

    model_config = {"from_attributes": True}


class ActivityStreamOut(BaseModel):
    splits: list[dict[str, Any]] | None
    series: dict[str, Any] | None
    sample_count: int | None

    model_config = {"from_attributes": True}


class ActivityDetail(ActivitySummary):
    elevation_loss_m: float | None
    avg_cadence: float | None
    max_cadence: float | None
    best_pace_s_per_km: float | None
    notes: str | None
    raw_summary: dict[str, Any] | None
    stream: ActivityStreamOut | None = None


class ActivityListOut(BaseModel):
    items: list[ActivitySummary]
    total: int
    page: int
    page_size: int


class RivalsOut(BaseModel):
    """Earlier activities over about the same distance."""

    last: ActivitySummary | None
    best: ActivitySummary | None


class ImportResultOut(BaseModel):
    created: int
    updated: int
    upgraded: int
    skipped: int
    errors: list[str] = Field(default_factory=list)
    activity_id: int | None = None
