"""Analytics schemas."""

from datetime import date

from pydantic import BaseModel


class DaySquareOut(BaseModel):
    day: date
    distance_m: float
    duration_s: float
    count: int


class HeatmapOut(BaseModel):
    year: int
    days: list[DaySquareOut]
    current_streak: int
    longest_streak: int
    quiet_weeks: int
    total_distance_m: float
    total_duration_s: float
    total_activities: int
