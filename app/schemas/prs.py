"""PR / best-effort schemas."""

from datetime import date, datetime

from pydantic import BaseModel


class EffortOut(BaseModel):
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


class PRReportOut(BaseModel):
    efforts: list[EffortOut]
    longest_run: EffortOut
    biggest_climb: EffortOut
    targets: dict[str, int]
