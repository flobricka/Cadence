"""Upsert daily_health rows from Garmin Personal API payloads."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.daily_health import DailyHealth
from app.schemas.garmin import HealthMetricStatus, HealthState


def _as_date(value: object | None) -> date | None:
    if value is None:
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    text = str(value).strip()
    if not text:
        return None
    # epoch ms
    if text.isdigit() and len(text) >= 12:
        try:
            return datetime.fromtimestamp(int(text) / 1000.0).date()
        except (OverflowError, OSError, ValueError):
            return None
    text = text.replace("Z", "").split("T")[0].split(" ")[0]
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _as_float(value: object | None) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


def _as_int(value: object | None) -> int | None:
    number = _as_float(value)
    if number is None:
        return None
    return int(number)


def _iter_records(payload: Any) -> list[dict[str, Any]]:
    if payload is None:
        return []
    if isinstance(payload, list):
        return [item for item in payload if isinstance(item, dict)]
    if isinstance(payload, dict):
        for key in (
            "data",
            "entries",
            "dailySleepDTO",
            "hrvSummaries",
            "bodyBatteryValuesArray",
            "maxMetDataDTOList",
            "calendarDate",
        ):
            nested = payload.get(key)
            if isinstance(nested, list):
                return [item for item in nested if isinstance(item, dict)]
        # Single-day object
        if any(k in payload for k in ("calendarDate", "date", "day", "summaryDate")):
            return [payload]
    return []


def _day_key(item: dict[str, Any]) -> date | None:
    for key in (
        "calendarDate",
        "date",
        "day",
        "summaryDate",
        "sleepDate",
        "startDate",
        "reportDate",
    ):
        found = _as_date(item.get(key))
        if found is not None:
            return found
    # Nested DTO
    for nest_key in ("dailySleepDTO", "hrvSummary", "wellnessUserDailySummary"):
        nested = item.get(nest_key)
        if isinstance(nested, dict):
            found = _day_key(nested)
            if found is not None:
                return found
    return None


async def _get_or_create(session: AsyncSession, day: date) -> DailyHealth:
    result = await session.execute(select(DailyHealth).where(DailyHealth.day == day))
    row = result.scalar_one_or_none()
    if row is not None:
        return row
    row = DailyHealth(day=day)
    session.add(row)
    await session.flush()
    return row


async def upsert_from_daily_summaries(
    session: AsyncSession,
    payload: Any,
) -> set[date]:
    touched: set[date] = set()
    for item in _iter_records(payload):
        day = _day_key(item)
        if day is None:
            continue
        row = await _get_or_create(session, day)
        rhr = _as_float(
            item.get("restingHeartRate")
            or item.get("restingHr")
            or item.get("rhr")
        )
        steps = _as_int(item.get("totalSteps") or item.get("steps"))
        stress = _as_float(
            item.get("averageStressLevel")
            or item.get("stressLevel")
            or item.get("stress")
        )
        body_battery = _as_float(
            item.get("bodyBatteryMostRecentValue")
            or item.get("bodyBatteryChargedValue")
            or item.get("bodyBattery")
        )
        if rhr is not None:
            row.resting_hr = rhr
        if steps is not None:
            row.steps = steps
        if stress is not None:
            row.stress = stress
        if body_battery is not None:
            row.body_battery = body_battery
        touched.add(day)
    return touched


async def upsert_from_hrv(session: AsyncSession, payload: Any) -> set[date]:
    touched: set[date] = set()
    for item in _iter_records(payload):
        summary = item.get("hrvSummary") if isinstance(item.get("hrvSummary"), dict) else item
        day = _day_key(item) or _day_key(summary if isinstance(summary, dict) else {})
        if day is None or not isinstance(summary, dict):
            continue
        hrv = _as_float(
            summary.get("lastNightAvg")
            or summary.get("weeklyAvg")
            or summary.get("hrvValue")
            or summary.get("avgHrv")
        )
        if hrv is None:
            continue
        row = await _get_or_create(session, day)
        row.hrv = hrv
        touched.add(day)
    return touched


async def upsert_from_sleep(session: AsyncSession, payload: Any) -> set[date]:
    touched: set[date] = set()
    records = _iter_records(payload)
    if not records and isinstance(payload, dict) and "dailySleepDTO" in payload:
        records = [payload]
    for item in records:
        dto = item.get("dailySleepDTO") if isinstance(item.get("dailySleepDTO"), dict) else item
        day = _day_key(item) or _day_key(dto if isinstance(dto, dict) else {})
        if day is None or not isinstance(dto, dict):
            continue
        sleep_s = _as_int(
            dto.get("sleepTimeSeconds")
            or dto.get("totalSleepSeconds")
            or dto.get("sleepSeconds")
        )
        if sleep_s is None:
            continue
        row = await _get_or_create(session, day)
        row.sleep_seconds = sleep_s
        touched.add(day)
    return touched


async def upsert_from_body_battery(session: AsyncSession, payload: Any) -> set[date]:
    touched: set[date] = set()
    for item in _iter_records(payload):
        day = _day_key(item)
        if day is None:
            continue
        value = _as_float(
            item.get("bodyBatteryMostRecentValue")
            or item.get("charged")
            or item.get("bodyBattery")
            or item.get("value")
        )
        # Array form: bodyBatteryValuesArray = [[ts, level], ...]
        if value is None:
            arr = item.get("bodyBatteryValuesArray")
            if isinstance(arr, list) and arr:
                last = arr[-1]
                if isinstance(last, (list, tuple)) and len(last) >= 2:
                    value = _as_float(last[1])
        if value is None:
            continue
        row = await _get_or_create(session, day)
        row.body_battery = value
        touched.add(day)
    return touched


async def upsert_from_maxmet(session: AsyncSession, payload: Any) -> set[date]:
    touched: set[date] = set()
    for item in _iter_records(payload):
        day = _day_key(item)
        if day is None:
            continue
        vo2 = _as_float(
            item.get("vo2MaxPreciseValue")
            or item.get("vo2MaxValue")
            or item.get("vO2MaxValue")
            or item.get("vo2max")
            or item.get("fitnessAge")
        )
        # Nested generic
        generic = item.get("generic")
        if vo2 is None and isinstance(generic, dict):
            vo2 = _as_float(generic.get("vo2MaxPreciseValue") or generic.get("vo2MaxValue"))
        if vo2 is None:
            continue
        row = await _get_or_create(session, day)
        row.vo2max = vo2
        touched.add(day)
    return touched


async def latest_metric_day(
    session: AsyncSession,
    column: str,
) -> date | None:
    attr = getattr(DailyHealth, column)
    result = await session.execute(
        select(DailyHealth.day)
        .where(attr.is_not(None))
        .order_by(DailyHealth.day.desc())
        .limit(1)
    )
    return result.scalar_one_or_none()


def classify_health_state(
    *,
    connected: bool,
    last_day: date | None,
    today: date | None = None,
    stale_after_days: int = 7,
) -> tuple[HealthState, str, int | None]:
    if not connected:
        return "unavailable", "Connect a Garmin Personal API key to sync this metric.", None
    if last_day is None:
        return "pending", "Waiting on the next Garmin pull for this metric.", None
    ref = today or date.today()
    age = (ref - last_day).days
    if age >= stale_after_days:
        return "stale", f"Last value is {age} days old.", age
    return "confirmed", "Confirmed from last successful pull.", age


async def build_health_statuses(
    session: AsyncSession,
    *,
    connected: bool,
    today: date | None = None,
) -> list[HealthMetricStatus]:
    metrics = [
        ("hr_zones", "HR zones", "resting_hr"),  # proxy until zones stored separately
        ("vo2max", "VO2max series", "vo2max"),
        ("sleep", "Sleep summary", "sleep_seconds"),
        ("body_battery", "Body Battery", "body_battery"),
        ("hrv", "HRV", "hrv"),
        ("rhr", "Resting HR", "resting_hr"),
    ]
    # HR zones come from biometric endpoint; treat resting_hr presence as weak signal —
    # better: check if we ever synced zones via a marker. For UI we use a dedicated check.
    out: list[HealthMetricStatus] = []
    for key, label, column in metrics:
        if key == "hr_zones":
            # Confirmed if any daily health row exists (zones fetched alongside sync)
            last = await latest_metric_day(session, "resting_hr")
            # Also consider connected+successful sync of zones separately via column presence
            state, detail, age = classify_health_state(
                connected=connected, last_day=last, today=today
            )
            if connected and last is None:
                state, detail, age = "pending", "HR zones pending next biometric pull.", None
            out.append(
                HealthMetricStatus(
                    key=key,
                    label=label,
                    state=state,
                    detail=detail,
                    last_day=last.isoformat() if last else None,
                    age_days=age,
                )
            )
            continue

        last = await latest_metric_day(session, column)
        state, detail, age = classify_health_state(
            connected=connected, last_day=last, today=today
        )
        out.append(
            HealthMetricStatus(
                key=key,
                label=label,
                state=state,
                detail=detail,
                last_day=last.isoformat() if last else None,
                age_days=age,
            )
        )
    return out


def chunk_date_range(
    start: date,
    end: date,
    *,
    max_days: int,
) -> list[tuple[date, date]]:
    """Inclusive date chunks respecting Garmin range limits."""
    if start > end:
        return []
    chunks: list[tuple[date, date]] = []
    cursor = start
    span = timedelta(days=max_days - 1)
    while cursor <= end:
        chunk_end = min(cursor + span, end)
        chunks.append((cursor, chunk_end))
        cursor = chunk_end + timedelta(days=1)
    return chunks
