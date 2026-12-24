"""Schemas for Garmin Workout Push (never echo tokens/passwords)."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

PushStatus = Literal["connected", "pending_mfa", "expired", "disconnected"]
PushSource = Literal["credentials", "token_bundle"]


class GarminPushConnectRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=256)

    @field_validator("email")
    @classmethod
    def strip_email(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("email is required")
        return cleaned


class GarminPushMfaRequest(BaseModel):
    mfa_ticket: str = Field(min_length=8, max_length=128)
    mfa_code: str = Field(min_length=4, max_length=8)

    @field_validator("mfa_code")
    @classmethod
    def digits_only(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned.isdigit():
            raise ValueError("mfa_code must be numeric")
        return cleaned


class GarminPushImportTokenRequest(BaseModel):
    """Paste JSON or base64(JSON) garminconnect token dump."""

    bundle: str = Field(min_length=8, max_length=200_000)


class GarminPushStatusOut(BaseModel):
    status: PushStatus
    source: PushSource | None = None
    expires_at: datetime | None = None
    updated_at: datetime | None = None
    mfa_pending: bool = False


class GarminPushConnectOut(BaseModel):
    status: PushStatus
    source: PushSource | None = None
    expires_at: datetime | None = None
    mfa_ticket: str | None = None


class GarminPushDisconnectOut(BaseModel):
    status: Literal["disconnected"]
    detail: str


class GarminPushSessionResultOut(BaseModel):
    session_id: int
    ok: bool
    garmin_workout_id: str | None = None
    garmin_scheduled_date: date | None = None
    garmin_pushed_at: datetime | None = None
    error: str | None = None


class GarminPushSessionOut(BaseModel):
    session_id: int
    ok: bool
    garmin_workout_id: str | None = None
    garmin_scheduled_date: date | None = None
    garmin_pushed_at: datetime | None = None
    error: str | None = None
    detail: str | None = None


class GarminPushWeekOut(BaseModel):
    plan_id: int
    week_number: int
    pushed: int
    failed: int
    results: list[GarminPushSessionResultOut]
