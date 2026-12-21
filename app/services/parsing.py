"""Shared parsers for Garmin CSV/FIT duration, pace, and distance fields."""

from __future__ import annotations

import math
import re
from datetime import UTC, datetime

PLACEHOLDER = frozenset({"", "--", "—", "n/a", "N/A", "null", "None"})


def is_placeholder(value: object | None) -> bool:
    if value is None:
        return True
    text = str(value).strip()
    return text in PLACEHOLDER


def parse_float(value: object | None) -> float | None:
    if is_placeholder(value):
        return None
    text = str(value).strip().replace(",", "")
    # Strip unit suffixes commonly present in exports
    text = re.sub(r"\s*(km|m|mi|bpm|kcal|cal|spm)$", "", text, flags=re.IGNORECASE)
    try:
        result = float(text)
    except ValueError:
        return None
    if math.isnan(result) or math.isinf(result):
        return None
    return result


def parse_duration_seconds(value: object | None) -> float | None:
    """Parse `MM:SS`, `H:MM:SS`, or decimal seconds."""
    if is_placeholder(value):
        return None
    text = str(value).strip()
    if re.fullmatch(r"\d+(\.\d+)?", text):
        return float(text)
    parts = text.split(":")
    if not all(p.replace(".", "", 1).isdigit() for p in parts):
        return None
    try:
        nums = [float(p) for p in parts]
    except ValueError:
        return None
    if len(nums) == 2:
        minutes, seconds = nums
        return minutes * 60 + seconds
    if len(nums) == 3:
        hours, minutes, seconds = nums
        return hours * 3600 + minutes * 60 + seconds
    return None


def parse_pace_s_per_km(value: object | None) -> float | None:
    """Parse pace like `4:45`, `4:45 /km`, or decimal s/km."""
    if is_placeholder(value):
        return None
    text = str(value).strip()
    text = re.sub(r"\s*/\s*km$", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s*min/?km$", "", text, flags=re.IGNORECASE)
    return parse_duration_seconds(text)


def parse_distance_meters(
    value: object | None,
    *,
    unit_hint: str | None = None,
) -> float | None:
    """Parse distance; Garmin CSV distances are typically kilometers."""
    if is_placeholder(value):
        return None
    text = str(value).strip().lower().replace(",", "")
    unit = (unit_hint or "").lower()
    if text.endswith(" mi") or "mile" in unit:
        number = parse_float(text.replace(" mi", "").replace(" miles", ""))
        return None if number is None else number * 1609.344
    if text.endswith(" m") and not text.endswith(" km"):
        number = parse_float(text[:-1])
        return number
    if text.endswith(" km"):
        number = parse_float(text[:-2])
        return None if number is None else number * 1000.0
    number = parse_float(text)
    if number is None:
        return None
    # Heuristic: values under 1000 without unit are km in Garmin exports
    if unit in {"m", "meter", "meters"}:
        return number
    return number * 1000.0


def parse_datetime(value: object | None) -> datetime | None:
    if is_placeholder(value):
        return None
    text = str(value).strip()
    formats = (
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%dT%H:%M:%SZ",
        "%Y-%m-%dT%H:%M:%S%z",
        "%m/%d/%Y %H:%M:%S",
        "%m/%d/%Y %H:%M",
        "%d/%m/%Y %H:%M:%S",
        "%d/%m/%Y %H:%M",
        "%Y-%m-%d",
    )
    for fmt in formats:
        try:
            dt = datetime.strptime(text.replace("Z", "+0000"), fmt)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=UTC)
            return dt
        except ValueError:
            continue
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt
    except ValueError:
        return None


def normalize_sport(value: object | None) -> str:
    if is_placeholder(value):
        return "running"
    text = str(value).strip().lower()
    mapping = {
        "run": "running",
        "running": "running",
        "trail running": "trail_running",
        "treadmill running": "treadmill_running",
        "indoor running": "indoor_running",
        "cycling": "cycling",
        "bike": "cycling",
        "biking": "cycling",
        "indoor cycling": "indoor_cycling",
        "swimming": "swimming",
        "pool swimming": "pool_swimming",
        "open water swimming": "open_water_swimming",
        "strength": "strength",
        "strength training": "strength",
        "hiking": "hiking",
        "walking": "walking",
    }
    return mapping.get(text, re.sub(r"[^a-z0-9]+", "_", text).strip("_") or "other")
