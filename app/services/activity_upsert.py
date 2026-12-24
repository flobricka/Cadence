"""Deduplicating activity upsert (garmin_activity_id, then start_time+distance+sport)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.models.activity import Activity, ActivityStream
from app.services.parsing import sports_compatible


@dataclass
class ActivityPayload:
    garmin_activity_id: str | None
    sport: str
    title: str | None
    start_time: datetime
    duration_s: float | None
    moving_time_s: float | None
    distance_m: float | None
    elevation_gain_m: float | None
    elevation_loss_m: float | None
    avg_hr: float | None
    max_hr: float | None
    avg_cadence: float | None
    max_cadence: float | None
    avg_pace_s_per_km: float | None
    best_pace_s_per_km: float | None
    calories: float | None
    source: str
    raw_summary: dict[str, Any] | None = None
    notes: str | None = None
    splits: list[dict[str, Any]] | None = None
    series: dict[str, Any] | None = None


@dataclass
class UpsertResult:
    activity: Activity
    created: bool
    upgraded: bool


def _ensure_aware(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt


def distance_tolerance_meters(distance_m: float, base_tol: float) -> float:
    """Absolute floor plus 1% of distance (covers CSV km rounding vs FIT meters)."""
    return max(base_tol, abs(distance_m) * 0.01)


def _candidate_score(
    existing: Activity,
    *,
    start: datetime,
    distance_m: float,
) -> tuple[float, float]:
    existing_start = _ensure_aware(existing.start_time)
    time_delta = abs((existing_start - start).total_seconds())
    dist_delta = abs((existing.distance_m or 0.0) - distance_m)
    return (time_delta, dist_delta)


async def find_existing(
    session: AsyncSession,
    payload: ActivityPayload,
) -> Activity | None:
    settings = get_settings()
    if payload.garmin_activity_id:
        by_id = await session.execute(
            select(Activity)
            .options(selectinload(Activity.stream))
            .where(Activity.garmin_activity_id == payload.garmin_activity_id)
        )
        found = by_id.scalar_one_or_none()
        if found is not None:
            return found

    if payload.start_time is None or payload.distance_m is None:
        return None

    start = _ensure_aware(payload.start_time)
    distance_m = float(payload.distance_m)
    tol = timedelta(seconds=settings.dedup_time_tolerance_seconds)
    dist_tol = distance_tolerance_meters(
        distance_m,
        settings.dedup_distance_tolerance_meters,
    )
    # Widen SQL window slightly; final distance check uses the same tolerance.
    by_time_dist = await session.execute(
        select(Activity)
        .options(selectinload(Activity.stream))
        .where(
            and_(
                Activity.start_time >= start - tol,
                Activity.start_time <= start + tol,
                Activity.distance_m.is_not(None),
                Activity.distance_m >= distance_m - dist_tol,
                Activity.distance_m <= distance_m + dist_tol,
            )
        )
        .order_by(Activity.id.asc())
    )
    candidates = list(by_time_dist.scalars().all())
    if not candidates:
        return None

    compatible: list[Activity] = []
    for existing in candidates:
        # Never merge two rows that already carry distinct Garmin activity ids.
        if (
            payload.garmin_activity_id
            and existing.garmin_activity_id
            and payload.garmin_activity_id != existing.garmin_activity_id
        ):
            continue
        if not sports_compatible(payload.sport, existing.sport):
            continue
        existing_distance = existing.distance_m
        if existing_distance is None:
            continue
        if abs(existing_distance - distance_m) > dist_tol:
            continue
        compatible.append(existing)

    if not compatible:
        return None

    return min(
        compatible,
        key=lambda a: _candidate_score(a, start=start, distance_m=distance_m),
    )


def _is_blank_metadata(value: object | None) -> bool:
    """True when a user-editable string field is missing or whitespace-only."""
    if value is None:
        return True
    if isinstance(value, str):
        return value.strip() == ""
    return False


def _merge_fields(existing: Activity, payload: ActivityPayload) -> bool:
    """Merge richer payload into existing row. Returns True if upgraded (streams added).

    FIT/API payloads may overwrite scalars and attach streams. CSV payloads only fill
    nulls and never clobber FIT-sourced fields, streams, or garmin_activity_id.

    User-editable metadata (`title`, `notes`) is never overwritten when the existing
    value is already non-empty — periodic Garmin re-syncs must not clobber MCP/UI edits
    with generic device product names (e.g. ``fr265_small``).
    """
    upgraded = False
    # title/notes: fill blanks only; never clobber user/MCP edits on re-sync.
    user_editable_fields = frozenset({"title", "notes"})
    scalar_fields = (
        "sport",
        "title",
        "start_time",
        "duration_s",
        "moving_time_s",
        "distance_m",
        "elevation_gain_m",
        "elevation_loss_m",
        "avg_hr",
        "max_hr",
        "avg_cadence",
        "max_cadence",
        "avg_pace_s_per_km",
        "best_pace_s_per_km",
        "calories",
        "notes",
    )
    richer_source = payload.source == "fit"
    for field in scalar_fields:
        new_val = getattr(payload, field)
        old_val = getattr(existing, field)
        if new_val is None:
            continue
        if field in user_editable_fields:
            if _is_blank_metadata(old_val):
                setattr(existing, field, new_val)
            continue
        # Prefer non-null / richer FIT values over sparse CSV; never downgrade FIT→CSV.
        if old_val is None or richer_source:
            setattr(existing, field, new_val)

    if payload.garmin_activity_id and not existing.garmin_activity_id:
        existing.garmin_activity_id = payload.garmin_activity_id

    if payload.raw_summary:
        existing.raw_summary = {
            **(existing.raw_summary or {}),
            **payload.raw_summary,
        }

    # Source preference: once we have fit, keep fit; csv stays csv until upgraded.
    if richer_source:
        if existing.source != "fit":
            upgraded = True
        existing.source = "fit"

    has_stream_payload = bool(payload.splits or payload.series)
    if has_stream_payload and richer_source:
        if existing.stream is None:
            existing.stream = ActivityStream(
                splits=payload.splits,
                series=payload.series,
                sample_count=_sample_count(payload.series),
            )
            upgraded = True
        else:
            if payload.splits:
                existing.stream.splits = payload.splits
            if payload.series:
                existing.stream.series = payload.series
                existing.stream.sample_count = _sample_count(payload.series)
            upgraded = True
        existing.has_streams = True

    return upgraded


def _sample_count(series: dict[str, Any] | None) -> int | None:
    if not series:
        return None
    for key in ("timestamps", "distance", "hr", "lat"):
        values = series.get(key)
        if isinstance(values, list):
            return len(values)
    return None


async def upsert_activity(
    session: AsyncSession,
    payload: ActivityPayload,
) -> UpsertResult:
    existing = await find_existing(session, payload)
    if existing is not None:
        upgraded = _merge_fields(existing, payload)
        await session.flush()
        return UpsertResult(activity=existing, created=False, upgraded=upgraded)

    activity = Activity(
        garmin_activity_id=payload.garmin_activity_id,
        sport=payload.sport,
        title=payload.title,
        start_time=_ensure_aware(payload.start_time),
        duration_s=payload.duration_s,
        moving_time_s=payload.moving_time_s,
        distance_m=payload.distance_m,
        elevation_gain_m=payload.elevation_gain_m,
        elevation_loss_m=payload.elevation_loss_m,
        avg_hr=payload.avg_hr,
        max_hr=payload.max_hr,
        avg_cadence=payload.avg_cadence,
        max_cadence=payload.max_cadence,
        avg_pace_s_per_km=payload.avg_pace_s_per_km,
        best_pace_s_per_km=payload.best_pace_s_per_km,
        calories=payload.calories,
        source=payload.source,
        has_streams=bool(payload.splits or payload.series),
        raw_summary=payload.raw_summary,
        notes=payload.notes,
    )
    if payload.splits or payload.series:
        activity.stream = ActivityStream(
            splits=payload.splits,
            series=payload.series,
            sample_count=_sample_count(payload.series),
        )
    session.add(activity)
    await session.flush()
    return UpsertResult(activity=activity, created=True, upgraded=False)
