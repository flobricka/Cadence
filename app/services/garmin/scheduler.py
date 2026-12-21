"""Lightweight in-process Garmin pull scheduler (no Redis/Celery)."""

from __future__ import annotations

import asyncio
import logging

from app.config import get_settings
from app.db import SessionLocal

logger = logging.getLogger(__name__)

_task: asyncio.Task[None] | None = None
_stop: asyncio.Event | None = None


async def _loop() -> None:
    assert _stop is not None
    settings = get_settings()
    interval = max(60, settings.garmin_sync_interval_minutes * 60)
    # Initial delay so app boot isn't blocked by a sync
    try:
        await asyncio.wait_for(_stop.wait(), timeout=min(30, interval))
        return
    except TimeoutError:
        pass

    while not _stop.is_set():
        try:
            await _run_once()
        except Exception:  # noqa: BLE001
            logger.exception("Scheduled Garmin sync crashed")
        try:
            await asyncio.wait_for(_stop.wait(), timeout=interval)
            break
        except TimeoutError:
            continue


async def _run_once() -> None:
    from app.services.garmin.sync import run_garmin_sync

    settings = get_settings()
    if not settings.garmin_sync_enabled:
        return
    async with SessionLocal() as session:
        try:
            outcome = await run_garmin_sync(session, settings=settings)
            await session.commit()
            logger.info(
                "Scheduled Garmin sync finished status=%s fetched=%s",
                outcome.run.status,
                outcome.run.activities_fetched,
            )
        except Exception:
            await session.rollback()
            raise


def start_scheduler() -> None:
    """Start background loop when enabled; no-op in tests / when disabled."""
    global _task, _stop
    settings = get_settings()
    if not settings.garmin_sync_enabled:
        logger.info("Garmin scheduler disabled (GARMIN_SYNC_ENABLED=false)")
        return
    if settings.app_env.lower() == "test":
        logger.info("Garmin scheduler disabled in test environment")
        return
    if _task is not None and not _task.done():
        return
    _stop = asyncio.Event()
    _task = asyncio.create_task(_loop(), name="garmin-sync-scheduler")
    logger.info(
        "Garmin scheduler started; interval=%sm lookback=%sd",
        settings.garmin_sync_interval_minutes,
        settings.garmin_sync_lookback_days,
    )


async def stop_scheduler() -> None:
    global _task, _stop
    if _stop is not None:
        _stop.set()
    if _task is not None:
        try:
            await asyncio.wait_for(_task, timeout=5)
        except (TimeoutError, asyncio.CancelledError):
            _task.cancel()
    _task = None
    _stop = None


def scheduler_running() -> bool:
    return _task is not None and not _task.done()
