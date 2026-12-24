"""Full JSON export schema."""

from typing import Any

from pydantic import BaseModel


class ExportOut(BaseModel):
    exported_at: str
    activities: list[dict[str, Any]]
    personal_records: list[dict[str, Any]]
    training_plans: list[dict[str, Any]]
    daily_health: list[dict[str, Any]]
    settings: dict[str, Any]
