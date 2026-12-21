"""On-demand / scheduled Garmin pull sync with single-flight locking."""

from __future__ import annotations

import contextlib
import logging
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.models.activity import Activity
from app.models.sync_run import SyncRun
from app.services.fit_import import import_fit_file
from app.services.garmin.client import (
    GarminApiError,
    GarminAuthError,
    GarminPersonalClient,
)
from app.services.garmin.credentials import (
    get_garmin_payload,
    update_cached_token,
)
from app.services.garmin.health import (
    chunk_date_range,
    upsert_from_body_battery,
    upsert_from_daily_summaries,
    upsert_from_hrv,
    upsert_from_maxmet,
    upsert_from_sleep,
)
from app.services.garmin.redact import safe_error_message
from app.services.parsing import normalize_sport

logger = logging.getLogger(__name__)

# Postgres advisory lock key for Garmin sync single-flight
_SYNC_LOCK_KEY = 872_364_033


@dataclass
class SyncOutcome:
    run: SyncRun
    acquired_lock: bool


async def try_acquire_sync_lock(session: AsyncSession) -> bool:
    """Non-blocking advisory lock; returns True if acquired."""
    result = await session.execute(
        text("SELECT pg_try_advisory_lock(:key)"),
        {"key": _SYNC_LOCK_KEY},
    )
    value = result.scalar()
    return bool(value)


async def release_sync_lock(session: AsyncSession) -> None:
    await session.execute(
        text("SELECT pg_advisory_unlock(:key)"),
        {"key": _SYNC_LOCK_KEY},
    )


async def has_running_sync(session: AsyncSession) -> bool:
    result = await session.execute(
        select(SyncRun.id)
        .where(SyncRun.provider == "garmin", SyncRun.status == "running")
        .limit(1)
    )
    return result.scalar_one_or_none() is not None


async def latest_sync_run(session: AsyncSession) -> SyncRun | None:
    result = await session.execute(
        select(SyncRun)
        .where(SyncRun.provider == "garmin")
        .order_by(SyncRun.started_at.desc())
        .limit(1)
    )
    return result.scalar_one_or_none()


async def archive_stats(session: AsyncSession) -> tuple[int, float]:
    count = (
        await session.execute(select(func.count()).select_from(Activity))
    ).scalar_one()
    distance = (
        await session.execute(select(func.coalesce(func.sum(Activity.distance_m), 0.0)))
    ).scalar_one()
    return int(count), float(distance)


def _activity_id(item: dict[str, Any]) -> str | None:
    for key in ("activityId", "activity_id", "id"):
        value = item.get(key)
        if value is not None and str(value).strip():
            return str(value).strip()
    return None


def _parse_activity_start(item: dict[str, Any]) -> datetime | None:
    for key in ("startTimeGMT", "startTimeLocal", "beginTimestamp", "startTime"):
        value = item.get(key)
        if value is None:
            continue
        if isinstance(value, (int, float)):
            # epoch ms
            ts = float(value)
            if ts > 1e12:
                ts /= 1000.0
            return datetime.fromtimestamp(ts, tz=UTC)
        text = str(value).strip()
        if not text:
            continue
        if text.isdigit():
            ts = float(text)
            if ts > 1e12:
                ts /= 1000.0
            return datetime.fromtimestamp(ts, tz=UTC)
        text = text.replace("Z", "+00:00")
        if " " in text and "T" not in text:
            text = text.replace(" ", "T")
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            continue
        return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
    return None


async def run_garmin_sync(
    session: AsyncSession,
    *,
    settings: Settings | None = None,
    days: int | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    force: bool = False,
) -> SyncOutcome:
    """
    Pull activities + daily health for the lookback window.

    Single-flight: advisory lock + running-row check. Concurrent callers get a
    skipped SyncRun pointing at the conflict.
    """
    cfg = settings or get_settings()
    lookback = days or cfg.garmin_sync_lookback_days

    payload = await get_garmin_payload(session)
    if payload is None:
        run = SyncRun(
            provider="garmin",
            status="failed",
            started_at=datetime.now(tz=UTC),
            finished_at=datetime.now(tz=UTC),
            lookback_days=lookback,
            error_summary="No Garmin Personal API key stored",
        )
        session.add(run)
        await session.flush()
        return SyncOutcome(run=run, acquired_lock=False)

    if not force and await has_running_sync(session):
        run = SyncRun(
            provider="garmin",
            status="skipped",
            started_at=datetime.now(tz=UTC),
            finished_at=datetime.now(tz=UTC),
            lookback_days=lookback,
            error_summary="Another Garmin sync is already running",
        )
        session.add(run)
        await session.flush()
        return SyncOutcome(run=run, acquired_lock=False)

    locked = await try_acquire_sync_lock(session)
    if not locked:
        run = SyncRun(
            provider="garmin",
            status="skipped",
            started_at=datetime.now(tz=UTC),
            finished_at=datetime.now(tz=UTC),
            lookback_days=lookback,
            error_summary="Could not acquire sync lock",
        )
        session.add(run)
        await session.flush()
        return SyncOutcome(run=run, acquired_lock=False)

    run = SyncRun(
        provider="garmin",
        status="running",
        started_at=datetime.now(tz=UTC),
        lookback_days=lookback,
    )
    session.add(run)
    await session.flush()

    secrets = [payload.api_key]
    if payload.access_token:
        secrets.append(payload.access_token)

    try:
        async def _persist_token(token: str, expires_at: datetime) -> None:
            await update_cached_token(session, token, expires_at)
            secrets.append(token)

        async with GarminPersonalClient(
            cfg,
            api_key=payload.api_key,
            access_token=payload.access_token,
            access_token_expires_at=payload.access_token_expires_at,
            transport=transport,
            on_token_refresh=_persist_token,
        ) as client:
            await client.ensure_access_token()
            if client.access_token and client.access_token not in secrets:
                secrets.append(client.access_token)

            end = date.today()
            start = end - timedelta(days=lookback - 1)

            # --- Activities ---
            fetched = 0
            created = 0
            upgraded = 0
            start_offset = 0
            page_size = 50
            activity_ids: list[str] = []
            while True:
                page = await client.search_activities(
                    start=start_offset,
                    limit=page_size,
                    start_date=start,
                    end_date=end,
                )
                if not page:
                    break
                for item in page:
                    aid = _activity_id(item)
                    if aid:
                        activity_ids.append(aid)
                fetched += len(page)
                if len(page) < page_size:
                    break
                start_offset += page_size
                if start_offset > 5000:
                    break

            for aid in activity_ids:
                try:
                    fit_bytes = await client.download_fit(aid)
                    summary, result = await import_fit_file(
                        session,
                        fit_bytes,
                        garmin_activity_id=aid,
                    )
                    created += summary.created
                    upgraded += summary.upgraded
                    # Enrich title/sport from metadata when useful
                    if result.activity.title is None or result.activity.sport == "other":
                        try:
                            detail = await client.get_activity(aid)
                            summary_dto = (
                                detail.get("summaryDTO")
                                if isinstance(detail.get("summaryDTO"), dict)
                                else detail
                            )
                            if isinstance(summary_dto, dict):
                                title = summary_dto.get("activityName") or detail.get(
                                    "activityName"
                                )
                                sport = summary_dto.get("activityType") or detail.get(
                                    "activityType"
                                )
                                if title and not result.activity.title:
                                    result.activity.title = str(title)
                                if isinstance(sport, dict):
                                    type_key = sport.get("typeKey") or sport.get("type")
                                    if type_key:
                                        result.activity.sport = normalize_sport(
                                            str(type_key)
                                        )
                                elif isinstance(sport, str) and sport:
                                    result.activity.sport = normalize_sport(sport)
                        except GarminApiError:
                            pass
                except (GarminApiError, ValueError) as exc:
                    logger.warning(
                        "Skipping activity %s: %s",
                        aid,
                        safe_error_message(exc, secrets),
                    )

            run.activities_fetched = fetched
            run.activities_created = created
            run.activities_upgraded = upgraded

            # --- Daily health ---
            health_days: set[date] = set()
            for chunk_start, chunk_end in chunk_date_range(start, end, max_days=180):
                summaries = await client.get_daily_summaries(chunk_start, chunk_end)
                health_days |= await upsert_from_daily_summaries(session, summaries)

            for chunk_start, chunk_end in chunk_date_range(start, end, max_days=31):
                sleep = await client.get_sleep_summaries(chunk_start, chunk_end)
                health_days |= await upsert_from_sleep(session, sleep)
                battery = await client.get_body_battery(chunk_start, chunk_end)
                health_days |= await upsert_from_body_battery(session, battery)

            for chunk_start, chunk_end in chunk_date_range(start, end, max_days=365):
                hrv = await client.get_hrv_daily(chunk_start, chunk_end)
                health_days |= await upsert_from_hrv(session, hrv)
                maxmet = await client.get_maxmet(chunk_start, chunk_end)
                health_days |= await upsert_from_maxmet(session, maxmet)

            # HR zones — fire-and-forget fetch (presence reflected via health status)
            with contextlib.suppress(GarminApiError):
                await client.get_hr_zones()

            run.health_days_synced = len(health_days)
            run.status = "succeeded"
            run.finished_at = datetime.now(tz=UTC)
            run.error_summary = None
            await session.flush()
            return SyncOutcome(run=run, acquired_lock=True)

    except GarminAuthError as exc:
        run.status = "failed"
        run.finished_at = datetime.now(tz=UTC)
        run.error_summary = safe_error_message(exc, secrets)
        await session.flush()
        return SyncOutcome(run=run, acquired_lock=True)
    except Exception as exc:  # noqa: BLE001 — persist failure, don't leak secrets
        logger.exception("Garmin sync failed: %s", safe_error_message(exc, secrets))
        run.status = "failed"
        run.finished_at = datetime.now(tz=UTC)
        run.error_summary = safe_error_message(exc, secrets)
        await session.flush()
        return SyncOutcome(run=run, acquired_lock=True)
    finally:
        try:
            await release_sync_lock(session)
        except Exception:  # noqa: BLE001
            logger.warning("Failed to release Garmin sync advisory lock")
