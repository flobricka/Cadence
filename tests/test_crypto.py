"""Fernet encryption-at-rest round-trip."""

import pytest
from app.models.integration_credential import IntegrationCredential
from app.security.crypto import CryptoError, decrypt_text, encrypt_text
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


def test_fernet_round_trip() -> None:
    secret = "garmin-personal-api-key-example"
    token = encrypt_text(secret)
    assert token != secret
    assert decrypt_text(token) == secret


def test_fernet_rejects_tampering() -> None:
    token = encrypt_text("hello")
    with pytest.raises(CryptoError):
        decrypt_text(token[:-4] + "xxxx")


@pytest.mark.asyncio
async def test_store_encrypted_credential(db_session: AsyncSession) -> None:
    payload = encrypt_text('{"api_key":"secret-value"}')
    row = IntegrationCredential(
        provider="garmin",
        label="personal",
        ciphertext=payload.encode("utf-8"),
    )
    db_session.add(row)
    await db_session.commit()

    loaded = (
        await db_session.execute(
            select(IntegrationCredential).where(IntegrationCredential.provider == "garmin")
        )
    ).scalar_one()
    assert decrypt_text(loaded.ciphertext.decode("utf-8")) == '{"api_key":"secret-value"}'
