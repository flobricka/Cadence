"""Binary `.fit` importer using fitdecode."""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, BinaryIO

import fitdecode
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.activity_upsert import ActivityPayload, UpsertResult, upsert_activity
from app.services.csv_import import ImportSummary
from app.services.parsing import normalize_sport


@dataclass
class _FitAccumulator:
    garmin_activity_id: str | None = None
    sport: str = "running"
    title: str | None = None
    start_time: datetime | None = None
    duration_s: float | None = None
    moving_time_s: float | None = None
    distance_m: float | None = None
    elevation_gain_m: float | None = None
    elevation_loss_m: float | None = None
    avg_hr: float | None = None
    max_hr: float | None = None
    avg_cadence: float | None = None
    max_cadence: float | None = None
    calories: float | None = None
    splits: list[dict[str, Any]] = field(default_factory=list)
    timestamps: list[str] = field(default_factory=list)
    lat: list[float | None] = field(default_factory=list)
    lon: list[float | None] = field(default_factory=list)
    hr: list[float | None] = field(default_factory=list)
    cadence: list[float | None] = field(default_factory=list)
    altitude: list[float | None] = field(default_factory=list)
    distance: list[float | None] = field(default_factory=list)
    speed: list[float | None] = field(default_factory=list)


def _semicircles_to_degrees(value: object | None) -> float | None:
    if value is None:
        return None
    try:
        return float(value) * (180.0 / 2**31)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


def _get(frame: fitdecode.FitDataMessage, name: str) -> Any:
    try:
        field = frame.get_field(name)
    except KeyError:
        return None
    if field is None:
        return None
    return field.value


def _as_datetime(value: object | None) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    return None


def _as_float(value: object | None) -> float | None:
    if value is None:
        return None
    try:
        return float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


def parse_fit_bytes(data: bytes) -> ActivityPayload:
    return parse_fit_file(io.BytesIO(data))


def parse_fit_file(fileobj: BinaryIO) -> ActivityPayload:
    acc = _FitAccumulator()
    with fitdecode.FitReader(fileobj) as reader:
        for frame in reader:
            if not isinstance(frame, fitdecode.FitDataMessage):
                continue
            name = frame.name
            if name == "file_id":
                # Device serial is not a Garmin activity id — ignore for dedup.
                product = _get(frame, "product")
                if product is not None and acc.title is None:
                    acc.title = str(product)
            elif name == "activity":
                ts = _as_datetime(_get(frame, "timestamp"))
                if ts and acc.start_time is None:
                    acc.start_time = ts
                total_timer = _as_float(_get(frame, "total_timer_time"))
                if total_timer is not None:
                    acc.duration_s = total_timer
            elif name == "session":
                ts = _as_datetime(_get(frame, "start_time")) or _as_datetime(
                    _get(frame, "timestamp")
                )
                if ts:
                    acc.start_time = ts
                sport = _get(frame, "sport")
                if sport is not None:
                    acc.sport = normalize_sport(str(sport))
                acc.duration_s = _as_float(_get(frame, "total_elapsed_time")) or acc.duration_s
                acc.moving_time_s = _as_float(_get(frame, "total_timer_time")) or acc.moving_time_s
                acc.distance_m = _as_float(_get(frame, "total_distance")) or acc.distance_m
                acc.elevation_gain_m = (
                    _as_float(_get(frame, "total_ascent")) or acc.elevation_gain_m
                )
                acc.elevation_loss_m = (
                    _as_float(_get(frame, "total_descent")) or acc.elevation_loss_m
                )
                acc.avg_hr = _as_float(_get(frame, "avg_heart_rate")) or acc.avg_hr
                acc.max_hr = _as_float(_get(frame, "max_heart_rate")) or acc.max_hr
                acc.avg_cadence = _as_float(_get(frame, "avg_cadence")) or acc.avg_cadence
                acc.max_cadence = _as_float(_get(frame, "max_cadence")) or acc.max_cadence
                acc.calories = _as_float(_get(frame, "total_calories")) or acc.calories
                # Prefer activity/session id from FIT when present
                activity_id = _get(frame, "activity_id") or _get(frame, "session_id")
                if activity_id is not None:
                    acc.garmin_activity_id = str(activity_id)
            elif name == "lap":
                lap_distance = _as_float(_get(frame, "total_distance"))
                lap_elapsed = _as_float(_get(frame, "total_elapsed_time"))
                lap_timer = _as_float(_get(frame, "total_timer_time"))
                pace = None
                if lap_distance and lap_distance > 0 and lap_timer:
                    pace = lap_timer / (lap_distance / 1000.0)
                acc.splits.append(
                    {
                        "distance_m": lap_distance,
                        "duration_s": lap_elapsed or lap_timer,
                        "moving_time_s": lap_timer,
                        "pace_s_per_km": pace,
                        "avg_hr": _as_float(_get(frame, "avg_heart_rate")),
                        "max_hr": _as_float(_get(frame, "max_heart_rate")),
                        "elevation_gain_m": _as_float(_get(frame, "total_ascent")),
                    }
                )
            elif name == "record":
                ts = _as_datetime(_get(frame, "timestamp"))
                acc.timestamps.append(ts.isoformat() if ts else "")
                acc.lat.append(_semicircles_to_degrees(_get(frame, "position_lat")))
                acc.lon.append(_semicircles_to_degrees(_get(frame, "position_long")))
                acc.hr.append(_as_float(_get(frame, "heart_rate")))
                acc.cadence.append(_as_float(_get(frame, "cadence")))
                alt = _get(frame, "enhanced_altitude") or _get(frame, "altitude")
                acc.altitude.append(_as_float(alt))
                dist = _as_float(_get(frame, "distance"))
                acc.distance.append(dist)
                speed = _as_float(
                    _get(frame, "enhanced_speed") or _get(frame, "speed")
                )
                acc.speed.append(speed)

    if acc.start_time is None:
        raise ValueError("FIT file missing session/activity start time")

    avg_pace = None
    if acc.distance_m and acc.distance_m > 0 and acc.duration_s:
        avg_pace = acc.duration_s / (acc.distance_m / 1000.0)

    # Derive pace series (s/km) from speed (m/s)
    pace_series: list[float | None] = []
    for spd in acc.speed:
        if spd and spd > 0:
            pace_series.append(1000.0 / spd)
        else:
            pace_series.append(None)

    series: dict[str, Any] | None = None
    if acc.timestamps:
        series = {
            "timestamps": acc.timestamps,
            "lat": acc.lat,
            "lon": acc.lon,
            "hr": acc.hr,
            "cadence": acc.cadence,
            "altitude": acc.altitude,
            "distance": acc.distance,
            "speed": acc.speed,
            "pace": pace_series,
        }

    return ActivityPayload(
        garmin_activity_id=acc.garmin_activity_id,
        sport=acc.sport,
        title=acc.title,
        start_time=acc.start_time,
        duration_s=acc.duration_s,
        moving_time_s=acc.moving_time_s,
        distance_m=acc.distance_m,
        elevation_gain_m=acc.elevation_gain_m,
        elevation_loss_m=acc.elevation_loss_m,
        avg_hr=acc.avg_hr,
        max_hr=acc.max_hr,
        avg_cadence=acc.avg_cadence,
        max_cadence=acc.max_cadence,
        avg_pace_s_per_km=avg_pace,
        best_pace_s_per_km=None,
        calories=acc.calories,
        source="fit",
        raw_summary={"fit": {"records": len(acc.timestamps), "laps": len(acc.splits)}},
        splits=acc.splits or None,
        series=series,
    )


async def import_fit_file(
    session: AsyncSession,
    data: bytes,
    *,
    garmin_activity_id: str | None = None,
) -> tuple[ImportSummary, UpsertResult]:
    payload = parse_fit_bytes(data)
    if garmin_activity_id:
        payload.garmin_activity_id = garmin_activity_id
    result = await upsert_activity(session, payload)
    summary = ImportSummary()
    if result.created:
        summary.created = 1
    else:
        summary.updated = 1
        if result.upgraded:
            summary.upgraded = 1
    return summary, result
