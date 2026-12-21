"""WebAuthn passkey registration, login, and management."""

from typing import Any

from fastapi import APIRouter, HTTPException, Request, Response, status

from app.deps import AppSettings, CurrentUser, DbSession, session_cookie_params
from app.schemas.auth import UserOut
from app.schemas.webauthn import (
    PasskeyListOut,
    PasskeyLoginVerifyRequest,
    PasskeyOut,
    PasskeyRegisterVerifyRequest,
)
from app.security.rate_limit import (
    client_ip,
    enforce_rate_limit,
    passkey_login_rate_limiter,
)
from app.services import auth as auth_service
from app.services import webauthn as webauthn_service

router = APIRouter(prefix="/auth/passkeys", tags=["passkeys"])


def _raise_webauthn(exc: webauthn_service.WebAuthnError) -> None:
    raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post("/register/options")
async def register_options(
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
) -> dict[str, Any]:
    return await webauthn_service.begin_registration(db, user, settings=settings)


@router.post("/register/verify", response_model=PasskeyOut)
async def register_verify(
    body: PasskeyRegisterVerifyRequest,
    request: Request,
    db: DbSession,
    user: CurrentUser,
    settings: AppSettings,
) -> PasskeyOut:
    try:
        cred = await webauthn_service.complete_registration(
            db,
            user,
            credential=body.credential,
            label=body.label,
            request_origin=request.headers.get("origin"),
            settings=settings,
        )
    except webauthn_service.WebAuthnError as exc:
        _raise_webauthn(exc)
    return PasskeyOut.model_validate(cred)


@router.post("/login/options")
async def login_options(
    request: Request,
    db: DbSession,
    settings: AppSettings,
) -> dict[str, Any]:
    enforce_rate_limit(passkey_login_rate_limiter, f"passkey-options:{client_ip(request)}")
    return await webauthn_service.begin_authentication(db, settings=settings)


@router.post("/login/verify", response_model=UserOut)
async def login_verify(
    body: PasskeyLoginVerifyRequest,
    request: Request,
    response: Response,
    db: DbSession,
    settings: AppSettings,
) -> UserOut:
    enforce_rate_limit(passkey_login_rate_limiter, f"passkey-verify:{client_ip(request)}")
    try:
        user, _cred = await webauthn_service.complete_authentication(
            db,
            credential=body.credential,
            request_origin=request.headers.get("origin"),
            settings=settings,
        )
    except webauthn_service.WebAuthnError as exc:
        _raise_webauthn(exc)

    _, token = await auth_service.create_session(
        db,
        user,
        user_agent=request.headers.get("user-agent"),
        ip_address=request.client.host if request.client else None,
        settings=settings,
    )
    params = session_cookie_params(settings)
    response.set_cookie(value=token, **params)  # type: ignore[arg-type]
    return UserOut.model_validate(user)


@router.get("", response_model=PasskeyListOut)
async def list_passkeys(
    db: DbSession,
    user: CurrentUser,
) -> PasskeyListOut:
    items = await webauthn_service.list_credentials_for_user(db, user.id)
    return PasskeyListOut(items=[PasskeyOut.model_validate(item) for item in items])


@router.delete("/{passkey_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_passkey(
    passkey_id: int,
    db: DbSession,
    user: CurrentUser,
) -> None:
    deleted = await webauthn_service.revoke_credential(db, user, passkey_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Passkey not found")
