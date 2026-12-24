"""Garmin Workout Push — connect / MFA / token-bundle / status / disconnect / push."""

from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException

from app.deps import CurrentUser, DbSession
from app.schemas.garmin_push import (
    GarminPushConnectOut,
    GarminPushConnectRequest,
    GarminPushDisconnectOut,
    GarminPushImportTokenRequest,
    GarminPushMfaRequest,
    GarminPushSessionOut,
    GarminPushStatusOut,
    GarminPushWeekOut,
)
from app.services import garmin_push as push_service
from app.services.garmin.redact import assert_no_plaintext
from app.services.garmin_push import GarminPushError

logger = logging.getLogger(__name__)

router = APIRouter(tags=["garmin-push"])


def _http(exc: GarminPushError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


@router.get("/garmin-push/status", response_model=GarminPushStatusOut)
async def garmin_push_status(
    _user: CurrentUser,
    db: DbSession,
) -> GarminPushStatusOut:
    data = await push_service.connection_status(db)
    return GarminPushStatusOut.model_validate(data)


@router.post("/garmin-push/connect", response_model=GarminPushConnectOut)
async def garmin_push_connect(
    body: GarminPushConnectRequest,
    _user: CurrentUser,
    db: DbSession,
) -> GarminPushConnectOut:
    try:
        data = await push_service.connect_with_credentials(
            db, email=body.email, password=body.password
        )
    except GarminPushError as exc:
        raise _http(exc) from exc
    out = GarminPushConnectOut.model_validate(data)
    assert_no_plaintext(out.model_dump(), [body.password, body.email])
    return out


@router.post("/garmin-push/verify-mfa", response_model=GarminPushConnectOut)
async def garmin_push_verify_mfa(
    body: GarminPushMfaRequest,
    _user: CurrentUser,
    db: DbSession,
) -> GarminPushConnectOut:
    try:
        data = await push_service.verify_mfa(
            db, mfa_ticket=body.mfa_ticket, mfa_code=body.mfa_code
        )
    except GarminPushError as exc:
        raise _http(exc) from exc
    out = GarminPushConnectOut.model_validate(data)
    assert_no_plaintext(out.model_dump(), [body.mfa_code, body.mfa_ticket])
    return out


@router.post("/garmin-push/import-token", response_model=GarminPushConnectOut)
async def garmin_push_import_token(
    body: GarminPushImportTokenRequest,
    _user: CurrentUser,
    db: DbSession,
) -> GarminPushConnectOut:
    """Accept a pasted or file-read JSON/base64 garminconnect token dump."""
    try:
        data = await push_service.import_token_bundle(db, bundle=body.bundle)
    except GarminPushError as exc:
        raise _http(exc) from exc
    out = GarminPushConnectOut.model_validate(data)
    assert_no_plaintext(out.model_dump(), [body.bundle])
    return out


@router.delete("/garmin-push/connection", response_model=GarminPushDisconnectOut)
async def garmin_push_disconnect(
    _user: CurrentUser,
    db: DbSession,
) -> GarminPushDisconnectOut:
    data = await push_service.disconnect(db)
    return GarminPushDisconnectOut.model_validate(data)


@router.post(
    "/plans/sessions/{session_id}/push-garmin",
    response_model=GarminPushSessionOut,
)
async def push_session_to_garmin(
    session_id: int,
    _user: CurrentUser,
    db: DbSession,
) -> GarminPushSessionOut:
    try:
        result = await push_service.push_session_by_id(db, session_id)
    except GarminPushError as exc:
        raise _http(exc) from exc
    detail = result.detail or (
        f"Sent to Garmin for {result.garmin_scheduled_date.isoformat()}"
        if result.ok and result.garmin_scheduled_date
        else result.error
    )
    return GarminPushSessionOut(
        session_id=result.session_id,
        ok=result.ok,
        garmin_workout_id=result.garmin_workout_id,
        garmin_scheduled_date=result.garmin_scheduled_date,
        garmin_pushed_at=result.garmin_pushed_at,
        error=result.error,
        detail=detail,
    )


@router.post(
    "/plans/{plan_id}/weeks/{week_number}/push-garmin",
    response_model=GarminPushWeekOut,
)
async def push_week_to_garmin(
    plan_id: int,
    week_number: int,
    _user: CurrentUser,
    db: DbSession,
) -> GarminPushWeekOut:
    try:
        data = await push_service.push_week(db, plan_id=plan_id, week_number=week_number)
    except GarminPushError as exc:
        raise _http(exc) from exc
    return GarminPushWeekOut.model_validate(data)
