"""Garmin Connect Activities CSV importer."""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.activity_upsert import ActivityPayload, UpsertResult, upsert_activity
from app.services.parsing import (
    is_placeholder,
    normalize_sport,
    parse_datetime,
    parse_distance_meters,
    parse_duration_seconds,
    parse_float,
    parse_pace_s_per_km,
)

# Map common Garmin Connect export header variants -> canonical keys
HEADER_ALIASES: dict[str, str] = {
    "activity type": "activity_type",
    "activity_type": "activity_type",
    "type": "activity_type",
    "date": "date",
    "start time": "date",
    "title": "title",
    "activity name": "title",
    "name": "title",
    "distance": "distance",
    "distance (km)": "distance",
    "calories": "calories",
    "time": "time",
    "duration": "time",
    "moving time": "moving_time",
    "elapsed time": "elapsed_time",
    "avg hr": "avg_hr",
    "average hr": "avg_hr",
    "avg heart rate": "avg_hr",
    "max hr": "max_hr",
    "maximum hr": "max_hr",
    "max heart rate": "max_hr",
    "avg pace": "avg_pace",
    "average pace": "avg_pace",
    "best pace": "best_pace",
    "total ascent": "elevation_gain",
    "elevation gain": "elevation_gain",
    "elev gain": "elevation_gain",
    "total descent": "elevation_loss",
    "elevation loss": "elevation_loss",
    "avg run cadence": "avg_cadence",
    "avg cadence": "avg_cadence",
    "max run cadence": "max_cadence",
    "max cadence": "max_cadence",
    "activity id": "garmin_activity_id",
    "activityid": "garmin_activity_id",
    "garmin activity id": "garmin_activity_id",
}


@dataclass
class ImportSummary:
    created: int = 0
    updated: int = 0
    upgraded: int = 0
    skipped: int = 0
    errors: list[str] = field(default_factory=list)


def _canonicalize_row(raw: dict[str, str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for key, value in raw.items():
        if key is None:
            continue
        canon = HEADER_ALIASES.get(key.strip().lower())
        if canon:
            out[canon] = value
    return out


def row_to_payload(row: dict[str, str]) -> ActivityPayload | None:
    start = parse_datetime(row.get("date"))
    if start is None:
        return None

    distance_m = parse_distance_meters(row.get("distance"))
    duration_s = parse_duration_seconds(row.get("time") or row.get("elapsed_time"))
    moving_time_s = parse_duration_seconds(row.get("moving_time"))
    avg_pace = parse_pace_s_per_km(row.get("avg_pace"))
    if avg_pace is None and distance_m and duration_s and distance_m > 0:
        avg_pace = duration_s / (distance_m / 1000.0)

    garmin_raw = row.get("garmin_activity_id")
    garmin_id = None if is_placeholder(garmin_raw) else str(garmin_raw).strip()

    return ActivityPayload(
        garmin_activity_id=garmin_id,
        sport=normalize_sport(row.get("activity_type")),
        title=(row.get("title") or None),
        start_time=start,
        duration_s=duration_s,
        moving_time_s=moving_time_s,
        distance_m=distance_m,
        elevation_gain_m=parse_float(row.get("elevation_gain")),
        elevation_loss_m=parse_float(row.get("elevation_loss")),
        avg_hr=parse_float(row.get("avg_hr")),
        max_hr=parse_float(row.get("max_hr")),
        avg_cadence=parse_float(row.get("avg_cadence")),
        max_cadence=parse_float(row.get("max_cadence")),
        avg_pace_s_per_km=avg_pace,
        best_pace_s_per_km=parse_pace_s_per_km(row.get("best_pace")),
        calories=parse_float(row.get("calories")),
        source="csv",
        raw_summary={"csv": dict(row)},
    )


async def import_garmin_csv(
    session: AsyncSession,
    content: str | bytes,
) -> ImportSummary:
    text = content.decode("utf-8-sig") if isinstance(content, bytes) else content.lstrip("\ufeff")

    reader = csv.DictReader(io.StringIO(text))
    if reader.fieldnames is None:
        return ImportSummary(errors=["CSV has no header row"])

    summary = ImportSummary()
    for index, raw in enumerate(reader, start=2):
        row = _canonicalize_row({k: (v or "") for k, v in raw.items() if k is not None})
        payload = row_to_payload(row)
        if payload is None:
            summary.skipped += 1
            summary.errors.append(f"row {index}: missing or invalid date")
            continue
        try:
            result: UpsertResult = await upsert_activity(session, payload)
        except Exception as exc:  # noqa: BLE001 — collect per-row failures
            summary.skipped += 1
            summary.errors.append(f"row {index}: {exc}")
            continue
        if result.created:
            summary.created += 1
        else:
            summary.updated += 1
            if result.upgraded:
                summary.upgraded += 1
    return summary


def parse_csv_preview(content: str | bytes, limit: int = 5) -> list[dict[str, Any]]:
    """Helper for tests / debugging."""
    text = content.decode("utf-8-sig") if isinstance(content, bytes) else content.lstrip("\ufeff")
    reader = csv.DictReader(io.StringIO(text))
    rows: list[dict[str, Any]] = []
    for raw in reader:
        row = _canonicalize_row({k: (v or "") for k, v in raw.items() if k is not None})
        payload = row_to_payload(row)
        if payload:
            rows.append(
                {
                    "start_time": payload.start_time.isoformat(),
                    "distance_m": payload.distance_m,
                    "duration_s": payload.duration_s,
                    "sport": payload.sport,
                }
            )
        if len(rows) >= limit:
            break
    return rows
