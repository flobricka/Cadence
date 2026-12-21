"""Pydantic schemas for Garmin Personal API integration endpoints."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

HealthState = Literal["confirmed", "pending", "stale", "unavailable"]
ConnectionState = Literal["connected", "disconnected"]
SyncStatus = Literal["running", "succeeded", "failed", "skipped", "never"]


class GarminKeyRequest(BaseModel):
    """Store or rotate the Personal API key. Never echoed back."""

    api_key: str = Field(min_length=8, max_length=512)
    key_expires_at: datetime | None = None
    validate_token: bool = True

    @field_validator("api_key")
    @classmethod
    def strip_key(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("api_key must not be empty")
        return cleaned


class HealthMetricStatus(BaseModel):
    key: str
    label: str
    state: HealthState
    detail: str
    last_day: str | None = None
    age_days: int | None = None


class SyncRunOut(BaseModel):
    id: int
    status: str
    started_at: datetime
    finished_at: datetime | None
    activities_fetched: int
    activities_created: int
    activities_upgraded: int
    health_days_synced: int
    error_summary: str | None
    lookback_days: int | None

    model_config = {"from_attributes": True}


class GarminStatusOut(BaseModel):
    connection: ConnectionState
    key_expires_at: datetime | None = None
    key_set_at: datetime | None = None
    token_cached: bool = False
    token_expires_at: datetime | None = None
    last_sync_at: datetime | None = None
    last_sync_status: SyncStatus = "never"
    last_sync: SyncRunOut | None = None
    archive_count: int = 0
    archive_distance_m: float = 0.0
    health: list[HealthMetricStatus] = Field(default_factory=list)
    sync_in_progress: bool = False


class GarminKeyStoredOut(BaseModel):
    detail: str
    connection: ConnectionState = "connected"
    key_expires_at: datetime | None = None
    validated: bool = False


class GarminSyncRequest(BaseModel):
    days: int | None = Field(default=None, ge=1, le=365)


class GarminSyncOut(BaseModel):
    run: SyncRunOut
    detail: str
