"""Fernet-encrypted Garmin Personal API key + bearer token storage."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.integration_credential import IntegrationCredential
from app.security.crypto import decrypt_bytes, encrypt_bytes

PROVIDER = "garmin"
LABEL = "personal"


@dataclass
class GarminCredentialPayload:
    api_key: str
    access_token: str | None = None
    access_token_expires_at: datetime | None = None
    key_expires_at: datetime | None = None
    key_set_at: datetime | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "api_key": self.api_key,
            "access_token": self.access_token,
            "access_token_expires_at": (
                self.access_token_expires_at.isoformat()
                if self.access_token_expires_at
                else None
            ),
            "key_expires_at": (
                self.key_expires_at.isoformat() if self.key_expires_at else None
            ),
            "key_set_at": self.key_set_at.isoformat() if self.key_set_at else None,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> GarminCredentialPayload:
        return cls(
            api_key=str(data["api_key"]),
            access_token=data.get("access_token"),
            access_token_expires_at=_parse_dt(data.get("access_token_expires_at")),
            key_expires_at=_parse_dt(data.get("key_expires_at")),
            key_set_at=_parse_dt(data.get("key_set_at")),
        )


def _parse_dt(value: object | None) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    text = str(value)
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _encrypt_payload(payload: GarminCredentialPayload) -> bytes:
    raw = json.dumps(payload.to_dict(), separators=(",", ":")).encode("utf-8")
    return encrypt_bytes(raw)


def _decrypt_payload(ciphertext: bytes) -> GarminCredentialPayload:
    raw = decrypt_bytes(ciphertext)
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict) or "api_key" not in data:
        raise ValueError("Invalid Garmin credential payload")
    return GarminCredentialPayload.from_dict(data)


async def get_credential_row(
    session: AsyncSession,
) -> IntegrationCredential | None:
    result = await session.execute(
        select(IntegrationCredential).where(
            IntegrationCredential.provider == PROVIDER,
            IntegrationCredential.label == LABEL,
        )
    )
    return result.scalar_one_or_none()


async def get_garmin_payload(session: AsyncSession) -> GarminCredentialPayload | None:
    row = await get_credential_row(session)
    if row is None:
        return None
    return _decrypt_payload(row.ciphertext)


async def store_garmin_credentials(
    session: AsyncSession,
    payload: GarminCredentialPayload,
) -> IntegrationCredential:
    ciphertext = _encrypt_payload(payload)
    row = await get_credential_row(session)
    if row is None:
        row = IntegrationCredential(
            provider=PROVIDER,
            label=LABEL,
            ciphertext=ciphertext,
            expires_at=payload.key_expires_at,
        )
        session.add(row)
    else:
        row.ciphertext = ciphertext
        row.expires_at = payload.key_expires_at
    await session.flush()
    return row


async def clear_garmin_credentials(session: AsyncSession) -> bool:
    row = await get_credential_row(session)
    if row is None:
        return False
    await session.delete(row)
    await session.flush()
    return True


async def update_cached_token(
    session: AsyncSession,
    access_token: str,
    expires_at: datetime,
) -> GarminCredentialPayload:
    payload = await get_garmin_payload(session)
    if payload is None:
        raise ValueError("No Garmin credentials stored")
    payload.access_token = access_token
    payload.access_token_expires_at = expires_at
    await store_garmin_credentials(session, payload)
    return payload
