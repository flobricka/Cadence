"""WebAuthn passkey ceremony, challenge, and session tests."""

from __future__ import annotations

import base64
import json
from datetime import UTC, datetime, timedelta
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from app.config import get_settings
from app.models.webauthn import WebAuthnChallenge, WebAuthnCredential
from app.services import webauthn as webauthn_service
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn.helpers import bytes_to_base64url
from webauthn.helpers.exceptions import InvalidAuthenticationResponse


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _client_data(*, challenge: str, origin: str, typ: str) -> str:
    payload = {
        "type": typ,
        "challenge": challenge,
        "origin": origin,
        "crossOrigin": False,
    }
    return _b64url(json.dumps(payload, separators=(",", ":")).encode("utf-8"))


def _registration_credential(challenge: str, origin: str = "http://test") -> dict[str, Any]:
    cred_id = _b64url(b"cred-id-aaaaaaaa")
    return {
        "id": cred_id,
        "rawId": cred_id,
        "type": "public-key",
        "response": {
            "clientDataJSON": _client_data(
                challenge=challenge, origin=origin, typ="webauthn.create"
            ),
            "attestationObject": _b64url(b"fake-attestation"),
            "transports": ["internal"],
        },
        "clientExtensionResults": {},
    }


def _authentication_credential(
    challenge: str,
    *,
    cred_id: str,
    origin: str = "http://test",
) -> dict[str, Any]:
    return {
        "id": cred_id,
        "rawId": cred_id,
        "type": "public-key",
        "response": {
            "clientDataJSON": _client_data(
                challenge=challenge, origin=origin, typ="webauthn.get"
            ),
            "authenticatorData": _b64url(b"fake-auth-data"),
            "signature": _b64url(b"fake-signature"),
            "userHandle": None,
        },
        "clientExtensionResults": {},
    }


@pytest.fixture
def origin_headers() -> dict[str, str]:
    return {"Origin": "http://test"}


@pytest.mark.asyncio
async def test_passkey_routes_require_auth_where_expected(client: AsyncClient) -> None:
    denied_register = await client.post("/api/v1/auth/passkeys/register/options")
    assert denied_register.status_code == 401

    denied_list = await client.get("/api/v1/auth/passkeys")
    assert denied_list.status_code == 401

    denied_delete = await client.delete("/api/v1/auth/passkeys/1")
    assert denied_delete.status_code == 401

    # Unauthenticated login options remain public
    options = await client.post("/api/v1/auth/passkeys/login/options")
    assert options.status_code == 200
    body = options.json()
    assert "challenge" in body
    assert body["rpId"] == "localhost"


@pytest.mark.asyncio
async def test_challenge_ttl_and_single_use(
    db_session: AsyncSession,
    owner,
) -> None:
    settings = get_settings()
    owner_id = owner.id
    options = await webauthn_service.begin_registration(
        db_session, owner, settings=settings
    )
    challenge = options["challenge"]
    await db_session.commit()

    # Expire the challenge
    row = (
        await db_session.execute(
            select(WebAuthnChallenge).where(WebAuthnChallenge.challenge == challenge)
        )
    ).scalar_one()
    row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    await db_session.commit()

    with pytest.raises(webauthn_service.WebAuthnError, match="expired"):
        await webauthn_service.consume_challenge(
            db_session,
            challenge_b64=challenge,
            purpose=webauthn_service.PURPOSE_REGISTRATION,
            user_id=owner_id,
        )
    await db_session.rollback()

    # Fresh challenge, consume once, replay rejected
    await db_session.refresh(owner)
    options2 = await webauthn_service.begin_registration(
        db_session, owner, settings=settings
    )
    challenge2 = options2["challenge"]
    await db_session.commit()

    first = await webauthn_service.consume_challenge(
        db_session,
        challenge_b64=challenge2,
        purpose=webauthn_service.PURPOSE_REGISTRATION,
        user_id=owner_id,
    )
    assert first.consumed_at is not None
    await db_session.commit()

    with pytest.raises(webauthn_service.WebAuthnError, match="already consumed"):
        await webauthn_service.consume_challenge(
            db_session,
            challenge_b64=challenge2,
            purpose=webauthn_service.PURPOSE_REGISTRATION,
            user_id=owner_id,
        )


@pytest.mark.asyncio
async def test_origin_mismatch_rejected(
    auth_client: AsyncClient,
    origin_headers: dict[str, str],
) -> None:
    options = await auth_client.post("/api/v1/auth/passkeys/register/options")
    assert options.status_code == 200
    challenge = options.json()["challenge"]
    credential = _registration_credential(challenge)

    bad = await auth_client.post(
        "/api/v1/auth/passkeys/register/verify",
        json={"credential": credential, "label": "iPhone Face ID"},
        headers={"Origin": "https://evil.example"},
    )
    assert bad.status_code == 400
    assert "Origin" in bad.json()["detail"]


@pytest.mark.asyncio
async def test_registration_login_session_revoke_lifecycle(
    client: AsyncClient,
    auth_client: AsyncClient,
    origin_headers: dict[str, str],
    db_session: AsyncSession,
) -> None:
    options = await auth_client.post("/api/v1/auth/passkeys/register/options")
    assert options.status_code == 200
    challenge = options.json()["challenge"]
    credential = _registration_credential(challenge)
    cred_bytes = base64.urlsafe_b64decode(credential["rawId"] + "==")
    public_key = b"\x01fake-public-key"

    verified = MagicMock()
    verified.credential_id = cred_bytes
    verified.credential_public_key = public_key
    verified.sign_count = 0
    verified.aaguid = "00000000-0000-0000-0000-000000000000"

    with patch(
        "app.services.webauthn.verify_registration_response",
        return_value=verified,
    ):
        reg = await auth_client.post(
            "/api/v1/auth/passkeys/register/verify",
            json={"credential": credential, "label": "iPhone Face ID"},
            headers=origin_headers,
        )
    assert reg.status_code == 200, reg.text
    body = reg.json()
    assert body["label"] == "iPhone Face ID"
    assert "public_key" not in body
    passkey_id = body["id"]

    listed = await auth_client.get("/api/v1/auth/passkeys")
    assert listed.status_code == 200
    items = listed.json()["items"]
    assert len(items) == 1
    assert items[0]["label"] == "iPhone Face ID"
    assert "public_key" not in items[0]

    # Replay registration challenge must fail
    with patch(
        "app.services.webauthn.verify_registration_response",
        return_value=verified,
    ):
        replay = await auth_client.post(
            "/api/v1/auth/passkeys/register/verify",
            json={"credential": credential, "label": "again"},
            headers=origin_headers,
        )
    assert replay.status_code == 400
    assert "consumed" in replay.json()["detail"].lower() or "challenge" in replay.json()[
        "detail"
    ].lower()

    # Logout so passkey login issues a fresh session cookie
    await auth_client.post("/api/v1/auth/logout")
    me_denied = await client.get("/api/v1/auth/me")
    assert me_denied.status_code == 401

    login_opts = await client.post("/api/v1/auth/passkeys/login/options")
    assert login_opts.status_code == 200
    login_challenge = login_opts.json()["challenge"]
    auth_cred = _authentication_credential(
        login_challenge, cred_id=credential["rawId"]
    )

    auth_verified = MagicMock()
    auth_verified.new_sign_count = 1
    auth_verified.credential_id = cred_bytes

    with patch(
        "app.services.webauthn.verify_authentication_response",
        return_value=auth_verified,
    ):
        login = await client.post(
            "/api/v1/auth/passkeys/login/verify",
            json={"credential": auth_cred},
            headers=origin_headers,
        )
    assert login.status_code == 200, login.text
    assert login.json()["username"] == "florian"
    assert "cadence_session" in login.cookies

    # Cookie shape matches Argon2id login (HttpOnly / SameSite / path)
    set_cookie = login.headers.get("set-cookie", "")
    assert "cadence_session=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie or "SameSite=Lax" in set_cookie

    me = await client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["username"] == "florian"

    # Sign count updated
    row = (
        await db_session.execute(
            select(WebAuthnCredential).where(WebAuthnCredential.id == passkey_id)
        )
    ).scalar_one()
    assert row.sign_count == 1
    assert row.last_used_at is not None

    revoked = await client.delete(f"/api/v1/auth/passkeys/{passkey_id}")
    assert revoked.status_code == 204

    empty = await client.get("/api/v1/auth/passkeys")
    assert empty.json()["items"] == []

    # Password login still works as fallback
    password_login = await client.post(
        "/api/v1/auth/login",
        json={"username": "florian", "password": "correct-horse-battery"},
    )
    assert password_login.status_code == 200
    assert "cadence_session" in password_login.cookies


@pytest.mark.asyncio
async def test_sign_count_rollback_rejected(
    auth_client: AsyncClient,
    origin_headers: dict[str, str],
    db_session: AsyncSession,
    owner,
) -> None:
    # Seed a credential with non-zero sign count
    cred_id = b"seeded-cred-id-bbbbbbbb"
    db_session.add(
        WebAuthnCredential(
            user_id=owner.id,
            credential_id=cred_id,
            public_key=b"\x02public",
            sign_count=5,
            label="Laptop",
        )
    )
    await db_session.commit()

    login_opts = await auth_client.post("/api/v1/auth/passkeys/login/options")
    challenge = login_opts.json()["challenge"]
    auth_cred = _authentication_credential(
        challenge, cred_id=bytes_to_base64url(cred_id)
    )

    with patch(
        "app.services.webauthn.verify_authentication_response",
        side_effect=InvalidAuthenticationResponse(
            "Response sign count of 3 was not greater than current count of 5"
        ),
    ):
        response = await auth_client.post(
            "/api/v1/auth/passkeys/login/verify",
            json={"credential": auth_cred},
            headers=origin_headers,
        )
    assert response.status_code == 401
    assert "sign count" in response.json()["detail"].lower()


@pytest.mark.asyncio
async def test_rp_id_mismatch_rejected(
    auth_client: AsyncClient,
    origin_headers: dict[str, str],
) -> None:
    from webauthn.helpers.exceptions import InvalidRegistrationResponse

    options = await auth_client.post("/api/v1/auth/passkeys/register/options")
    challenge = options.json()["challenge"]
    credential = _registration_credential(challenge)

    with patch(
        "app.services.webauthn.verify_registration_response",
        side_effect=InvalidRegistrationResponse("Unexpected RP ID hash"),
    ):
        response = await auth_client.post(
            "/api/v1/auth/passkeys/register/verify",
            json={"credential": credential, "label": "bad"},
            headers=origin_headers,
        )
    assert response.status_code == 400
    assert "RP ID" in response.json()["detail"]


@pytest.mark.asyncio
async def test_register_options_exclude_existing(
    auth_client: AsyncClient,
    origin_headers: dict[str, str],
) -> None:
    options = await auth_client.post("/api/v1/auth/passkeys/register/options")
    challenge = options.json()["challenge"]
    credential = _registration_credential(challenge)
    cred_bytes = base64.urlsafe_b64decode(credential["rawId"] + "==")

    verified = MagicMock()
    verified.credential_id = cred_bytes
    verified.credential_public_key = b"\x03key"
    verified.sign_count = 0
    verified.aaguid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"

    with patch(
        "app.services.webauthn.verify_registration_response",
        return_value=verified,
    ):
        ok = await auth_client.post(
            "/api/v1/auth/passkeys/register/verify",
            json={"credential": credential, "label": "Phone"},
            headers=origin_headers,
        )
    assert ok.status_code == 200

    again = await auth_client.post("/api/v1/auth/passkeys/register/options")
    assert again.status_code == 200
    exclude = again.json().get("excludeCredentials") or []
    assert len(exclude) == 1
    assert exclude[0]["id"] == credential["rawId"]
