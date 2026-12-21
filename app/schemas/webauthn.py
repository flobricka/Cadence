"""WebAuthn / passkey request and response schemas."""

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field


class PasskeyRegisterVerifyRequest(BaseModel):
    credential: dict[str, Any]
    label: str | None = Field(default=None, max_length=128)


class PasskeyLoginVerifyRequest(BaseModel):
    credential: dict[str, Any]


class PasskeyOut(BaseModel):
    id: int
    label: str | None
    created_at: datetime
    last_used_at: datetime | None

    model_config = {"from_attributes": True}


class PasskeyListOut(BaseModel):
    items: list[PasskeyOut]
