"""Dashboard archive aggregate schemas."""

from pydantic import BaseModel, Field


class RidgelineYearOut(BaseModel):
    year: int
    months: list[float] = Field(
        ...,
        description="12 monthly distance totals in km (Jan–Dec).",
        min_length=12,
        max_length=12,
    )


class MonthlySportKmOut(BaseModel):
    year: int
    month: int
    label: str
    running: float
    cycling: float
    other: float


class DashboardArchiveOut(BaseModel):
    total_distance_m: float
    total_activities: int
    first_year: int | None
    year_from: int
    year_to: int
    ridgeline: list[RidgelineYearOut]
    monthly_by_sport: list[MonthlySportKmOut]
