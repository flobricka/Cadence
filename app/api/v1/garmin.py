"""Garmin Personal API connection + pull sync endpoints."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, status

from app.deps import AppSettings, CurrentUser, DbSession
from app.schemas.garmin import (
    GarminKeyRequest,
    GarminKeyStoredOut,
    GarminStatusOut,
    GarminSyncOut,
    GarminSyncRequest,
    SyncRunOut,
)
from app.services.garmin.client import GarminAuthError, GarminPersonalClient
from app.services.garmin.credentials import (
    GarminCredentialPayload,
    clear_garmin_credentials,
    get_credential_row,
    get_garmin_payload,
    store_garmin_credentials,
)
from app.services.garmin.health import build_health_statuses
from app.services.garmin.redact import assert_no_plaintext, safe_error_message
from app.services.garmin.sync import (
    archive_stats,
    has_running_sync,
    latest_sync_run,
    run_garmin_sync,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/integrations/garmin", tags=["garmin"])


def _sync_status_literal(
    status_value: str | None,
) -> Literal["running", "succeeded", "failed", "skipped", "never"]:
    if status_value in {"running", "succeeded", "failed", "skipped"}:
        return status_value  # type: ignore[return-value]
    return "never"


@router.get("/status", response_model=GarminStatusOut)
async def garmin_status(
    _user: CurrentUser,
    db: DbSession,
) -> GarminStatusOut:
    payload = await get_garmin_payload(db)
    row = await get_credential_row(db)
    connected = payload is not None
    last = await latest_sync_run(db)
    count, distance = await archive_stats(db)
    health = await build_health_statuses(db, connected=connected)

    response = GarminStatusOut(
        connection="connected" if connected else "disconnected",
        key_expires_at=payload.key_expires_at if payload else None,
        key_set_at=payload.key_set_at if payload else (row.created_at if row else None),
        token_cached=bool(payload and payload.access_token),
        token_expires_at=payload.access_token_expires_at if payload else None,
        last_sync_at=last.finished_at or last.started_at if last else None,
        last_sync_status=_sync_status_literal(last.status if last else None),
        last_sync=SyncRunOut.model_validate(last) if last else None,
        archive_count=count,
        archive_distance_m=distance,
        health=health,
        sync_in_progress=await has_running_sync(db),
    )
    if payload is not None:
        assert_no_plaintext(
            response.model_dump(),
            [payload.api_key, payload.access_token or ""],
        )
    return response


@router.post("/key", response_model=GarminKeyStoredOut)
async def store_garmin_key(
    body: GarminKeyRequest,
    _user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
) -> GarminKeyStoredOut:
    validated = False
    access_token: str | None = None
    access_expires: datetime | None = None

    if body.validate_token:
        try:
            async with GarminPersonalClient(
                settings,
                api_key=body.api_key,
            ) as client:
                access_token, access_expires = await client.exchange_token()
                validated = True
        except GarminAuthError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Garmin rejected this Personal API key. Check the key and try again.",
            ) from exc
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "Garmin key validation failed: %s",
                safe_error_message(exc, [body.api_key]),
            )
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Could not reach Garmin to validate the key. Try again shortly.",
            ) from exc

    existing = await get_garmin_payload(db)
    payload = GarminCredentialPayload(
        api_key=body.api_key,
        access_token=access_token,
        access_token_expires_at=access_expires,
        key_expires_at=body.key_expires_at,
        key_set_at=datetime.now(tz=UTC),
    )
    # Preserve cached token if we skipped validation and rotating key matches
    if not body.validate_token and existing and existing.api_key == body.api_key:
        payload.access_token = existing.access_token
        payload.access_token_expires_at = existing.access_token_expires_at

    await store_garmin_credentials(db, payload)
    out = GarminKeyStoredOut(
        detail="Garmin Personal API key stored encrypted at rest.",
        connection="connected",
        key_expires_at=payload.key_expires_at,
        validated=validated,
    )
    assert_no_plaintext(out.model_dump(), [body.api_key, access_token or ""])
    return out


@router.delete("/key", response_model=GarminKeyStoredOut)
async def delete_garmin_key(
    _user: CurrentUser,
    db: DbSession,
) -> GarminKeyStoredOut:
    deleted = await clear_garmin_credentials(db)
    return GarminKeyStoredOut(
        detail=(
            "Garmin Personal API key and cached bearer token wiped."
            if deleted
            else "No Garmin key was stored."
        ),
        connection="disconnected",
        validated=False,
    )


@router.post("/sync", response_model=GarminSyncOut)
async def trigger_garmin_sync(
    _user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
    body: GarminSyncRequest | None = None,
) -> GarminSyncOut:
    payload = await get_garmin_payload(db)
    if payload is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Store a Garmin Personal API key before syncing.",
        )

    days = body.days if body is not None else None
    outcome = await run_garmin_sync(db, settings=settings, days=days)
    run = outcome.run

    if run.status == "skipped":
        detail = run.error_summary or "Sync skipped"
    elif run.status == "failed":
        detail = run.error_summary or "Sync failed"
    else:
        detail = (
            f"Synced {run.activities_fetched} activities "
            f"({run.activities_created} created, {run.activities_upgraded} upgraded); "
            f"{run.health_days_synced} health days."
        )

    out = GarminSyncOut(run=SyncRunOut.model_validate(run), detail=detail)
    assert_no_plaintext(
        out.model_dump(),
        [payload.api_key, payload.access_token or ""],
    )
    return out
