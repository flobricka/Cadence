"""WebAuthn passkey registration, authentication, and challenge lifecycle."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import bytes_to_base64url
from webauthn.helpers.exceptions import (
    InvalidAuthenticationResponse,
    InvalidRegistrationResponse,
)
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from app.config import Settings, get_settings
from app.models.user import User
from app.models.webauthn import WebAuthnChallenge, WebAuthnCredential

PURPOSE_REGISTRATION = "registration"
PURPOSE_AUTHENTICATION = "authentication"


class WebAuthnError(Exception):
    """Domain error for passkey ceremonies (mapped to HTTP by the API layer)."""

    def __init__(self, detail: str, *, status_code: int = 400) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


def _now() -> datetime:
    return datetime.now(UTC)


def _challenge_b64(challenge: bytes) -> str:
    return bytes_to_base64url(challenge)


def _options_dict(options: object) -> dict[str, Any]:
    parsed: dict[str, Any] = json.loads(options_to_json(options))  # type: ignore[arg-type]
    return parsed


def assert_expected_origin(request_origin: str | None, settings: Settings) -> None:
    """Strict browser Origin check against configured WEBAUTHN_ORIGIN."""
    if not request_origin:
        raise WebAuthnError("Missing Origin header", status_code=400)
    normalized = request_origin.strip().rstrip("/")
    if normalized != settings.webauthn_origin:
        raise WebAuthnError("Origin does not match WEBAUTHN_ORIGIN", status_code=400)


async def _persist_challenge(
    session: AsyncSession,
    *,
    challenge: bytes,
    purpose: str,
    user_id: int | None,
    settings: Settings,
) -> WebAuthnChallenge:
    row = WebAuthnChallenge(
        challenge=_challenge_b64(challenge),
        purpose=purpose,
        user_id=user_id,
        expires_at=_now() + timedelta(seconds=settings.webauthn_challenge_ttl_seconds),
    )
    session.add(row)
    await session.flush()
    return row


async def consume_challenge(
    session: AsyncSession,
    *,
    challenge_b64: str,
    purpose: str,
    user_id: int | None = None,
) -> WebAuthnChallenge:
    """Atomically consume a single-use challenge; reject expired / replayed rows."""
    now = _now()
    stmt = (
        update(WebAuthnChallenge)
        .where(
            WebAuthnChallenge.challenge == challenge_b64,
            WebAuthnChallenge.purpose == purpose,
            WebAuthnChallenge.consumed_at.is_(None),
            WebAuthnChallenge.expires_at > now,
        )
        .values(consumed_at=now)
        .returning(WebAuthnChallenge)
    )
    if user_id is not None:
        stmt = stmt.where(WebAuthnChallenge.user_id == user_id)

    result = await session.execute(stmt)
    row = result.scalar_one_or_none()
    if row is None:
        # Distinguish expired / already used / unknown for clearer clients
        existing = (
            await session.execute(
                select(WebAuthnChallenge).where(WebAuthnChallenge.challenge == challenge_b64)
            )
        ).scalar_one_or_none()
        if existing is None:
            raise WebAuthnError("Unknown or invalid challenge", status_code=400)
        if existing.purpose != purpose:
            raise WebAuthnError("Challenge purpose mismatch", status_code=400)
        if existing.consumed_at is not None:
            raise WebAuthnError("Challenge already consumed", status_code=400)
        expires = existing.expires_at
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=UTC)
        if expires <= now:
            raise WebAuthnError("Challenge expired", status_code=400)
        raise WebAuthnError("Challenge rejected", status_code=400)
    return row


async def list_credentials_for_user(
    session: AsyncSession, user_id: int
) -> list[WebAuthnCredential]:
    result = await session.execute(
        select(WebAuthnCredential)
        .where(WebAuthnCredential.user_id == user_id)
        .order_by(WebAuthnCredential.created_at.asc())
    )
    return list(result.scalars().all())


async def get_credential_by_id(
    session: AsyncSession, credential_id: bytes
) -> WebAuthnCredential | None:
    result = await session.execute(
        select(WebAuthnCredential).where(WebAuthnCredential.credential_id == credential_id)
    )
    return result.scalar_one_or_none()


async def begin_registration(
    session: AsyncSession,
    user: User,
    *,
    settings: Settings | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()
    existing = await list_credentials_for_user(session, user.id)
    exclude = [
        PublicKeyCredentialDescriptor(id=cred.credential_id) for cred in existing
    ]
    options = generate_registration_options(
        rp_id=cfg.webauthn_rp_id,
        rp_name=cfg.webauthn_rp_name,
        user_id=user.id.to_bytes(8, "big"),
        user_name=user.username,
        user_display_name=user.display_name or user.username,
        exclude_credentials=exclude or None,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.PREFERRED,
            user_verification=UserVerificationRequirement.PREFERRED,
        ),
    )
    await _persist_challenge(
        session,
        challenge=options.challenge,
        purpose=PURPOSE_REGISTRATION,
        user_id=user.id,
        settings=cfg,
    )
    return _options_dict(options)


async def complete_registration(
    session: AsyncSession,
    user: User,
    *,
    credential: dict[str, Any],
    label: str | None,
    request_origin: str | None,
    settings: Settings | None = None,
) -> WebAuthnCredential:
    cfg = settings or get_settings()
    assert_expected_origin(request_origin, cfg)

    # Challenge lives inside clientDataJSON; parse via verify after consume by
    # extracting challenge from the credential payload for atomic single-use.
    challenge_b64 = _extract_client_challenge(credential)
    await consume_challenge(
        session,
        challenge_b64=challenge_b64,
        purpose=PURPOSE_REGISTRATION,
        user_id=user.id,
    )

    try:
        verification = verify_registration_response(
            credential=credential,
            expected_challenge=_challenge_bytes(challenge_b64),
            expected_rp_id=cfg.webauthn_rp_id,
            expected_origin=cfg.webauthn_origin,
            require_user_verification=False,
        )
    except InvalidRegistrationResponse as exc:
        raise WebAuthnError(
            str(exc) or "Registration verification failed",
            status_code=400,
        ) from exc

    transports = credential.get("response", {}).get("transports")
    if transports is not None and not isinstance(transports, list):
        transports = None

    row = WebAuthnCredential(
        user_id=user.id,
        credential_id=verification.credential_id,
        public_key=verification.credential_public_key,
        sign_count=verification.sign_count,
        transports=transports,
        aaguid=verification.aaguid or None,
        label=(label or "").strip() or None,
    )
    session.add(row)
    await session.flush()
    return row


async def begin_authentication(
    session: AsyncSession,
    *,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Unauthenticated discoverable-credential login options."""
    cfg = settings or get_settings()
    options = generate_authentication_options(
        rp_id=cfg.webauthn_rp_id,
        user_verification=UserVerificationRequirement.PREFERRED,
    )
    await _persist_challenge(
        session,
        challenge=options.challenge,
        purpose=PURPOSE_AUTHENTICATION,
        user_id=None,
        settings=cfg,
    )
    return _options_dict(options)


async def complete_authentication(
    session: AsyncSession,
    *,
    credential: dict[str, Any],
    request_origin: str | None,
    settings: Settings | None = None,
) -> tuple[User, WebAuthnCredential]:
    cfg = settings or get_settings()
    assert_expected_origin(request_origin, cfg)

    challenge_b64 = _extract_client_challenge(credential)
    await consume_challenge(
        session,
        challenge_b64=challenge_b64,
        purpose=PURPOSE_AUTHENTICATION,
        user_id=None,
    )

    raw_id = credential.get("rawId") or credential.get("id")
    if not isinstance(raw_id, str) or not raw_id:
        raise WebAuthnError("Missing credential id", status_code=400)

    from webauthn.helpers import base64url_to_bytes

    cred_row = await get_credential_by_id(session, base64url_to_bytes(raw_id))
    if cred_row is None:
        raise WebAuthnError("Unknown passkey", status_code=401)

    try:
        verification = verify_authentication_response(
            credential=credential,
            expected_challenge=_challenge_bytes(challenge_b64),
            expected_rp_id=cfg.webauthn_rp_id,
            expected_origin=cfg.webauthn_origin,
            credential_public_key=cred_row.public_key,
            credential_current_sign_count=cred_row.sign_count,
            require_user_verification=False,
        )
    except InvalidAuthenticationResponse as exc:
        message = str(exc) or "Authentication verification failed"
        # Sign-count rollback / clone detection surfaces as InvalidAuthenticationResponse
        status = 401 if "sign count" in message.lower() else 400
        raise WebAuthnError(message, status_code=status) from exc

    # Enforce non-decreasing counters when either side uses non-zero counters
    # (py_webauthn already rejects rollback; mirror for clarity / tests).
    if (
        verification.new_sign_count > 0 or cred_row.sign_count > 0
    ) and verification.new_sign_count <= cred_row.sign_count:
        raise WebAuthnError(
            "Authenticator sign count rollback detected",
            status_code=401,
        )

    cred_row.sign_count = verification.new_sign_count
    cred_row.last_used_at = _now()
    await session.flush()

    result = await session.execute(select(User).where(User.id == cred_row.user_id))
    user = result.scalar_one()
    return user, cred_row


async def revoke_credential(
    session: AsyncSession,
    user: User,
    credential_pk: int,
) -> bool:
    result = await session.execute(
        select(WebAuthnCredential).where(
            WebAuthnCredential.id == credential_pk,
            WebAuthnCredential.user_id == user.id,
        )
    )
    row = result.scalar_one_or_none()
    if row is None:
        return False
    await session.delete(row)
    await session.flush()
    return True


def _extract_client_challenge(credential: dict[str, Any]) -> str:
    """Pull the base64url challenge from clientDataJSON without full verify yet."""
    import base64

    response = credential.get("response")
    if not isinstance(response, dict):
        raise WebAuthnError("Invalid credential response", status_code=400)
    client_data_b64 = response.get("clientDataJSON")
    if not isinstance(client_data_b64, str) or not client_data_b64:
        raise WebAuthnError("Missing clientDataJSON", status_code=400)

    # clientDataJSON may be standard base64 or base64url depending on client libs
    padded = client_data_b64 + "=" * (-len(client_data_b64) % 4)
    try:
        raw = base64.urlsafe_b64decode(padded.replace("+", "-").replace("/", "_"))
    except Exception as exc:  # noqa: BLE001
        raise WebAuthnError("Invalid clientDataJSON encoding", status_code=400) from exc
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise WebAuthnError("Invalid clientDataJSON", status_code=400) from exc
    challenge = payload.get("challenge")
    if not isinstance(challenge, str) or not challenge:
        raise WebAuthnError("Missing challenge in clientDataJSON", status_code=400)
    return challenge


def _challenge_bytes(challenge_b64: str) -> bytes:
    from webauthn.helpers import base64url_to_bytes

    return base64url_to_bytes(challenge_b64)
