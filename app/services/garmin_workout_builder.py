"""Convert TrainingPlanSession focus/notes into Garmin Connect workout JSON.

Parses common French/English interval patterns into ExecutableStepDTO /
RepeatGroupDTO structures. Falls back to a single open step when nothing
structured is found.
"""

from __future__ import annotations

import re
from typing import Any

from app.models.training_plan import TrainingPlanSession

# Garmin sport / step / condition / target ids (workout-service/workout/types)
SPORT_RUNNING = {"sportTypeId": 1, "sportTypeKey": "running", "displayOrder": 1}
SPORT_STRENGTH = {
    "sportTypeId": 5,
    "sportTypeKey": "strength_training",
    "displayOrder": 5,
}

STEP_WARMUP = {"stepTypeId": 1, "stepTypeKey": "warmup", "displayOrder": 1}
STEP_COOLDOWN = {"stepTypeId": 2, "stepTypeKey": "cooldown", "displayOrder": 2}
STEP_INTERVAL = {"stepTypeId": 3, "stepTypeKey": "interval", "displayOrder": 3}
STEP_RECOVERY = {"stepTypeId": 4, "stepTypeKey": "recovery", "displayOrder": 4}
STEP_REPEAT = {"stepTypeId": 6, "stepTypeKey": "repeat", "displayOrder": 6}

COND_TIME = {
    "conditionTypeId": 2,
    "conditionTypeKey": "time",
    "displayOrder": 2,
    "displayable": True,
}
COND_DISTANCE = {
    "conditionTypeId": 3,
    "conditionTypeKey": "distance",
    "displayOrder": 3,
    "displayable": True,
}
COND_ITERATIONS = {
    "conditionTypeId": 7,
    "conditionTypeKey": "iterations",
    "displayOrder": 7,
    "displayable": False,
}

TARGET_NONE = {
    "workoutTargetTypeId": 1,
    "workoutTargetTypeKey": "no.target",
    "displayOrder": 1,
}
TARGET_PACE = {
    "workoutTargetTypeId": 6,
    "workoutTargetTypeKey": "pace.zone",
    "displayOrder": 6,
}
TARGET_HR_LAP = {
    "workoutTargetTypeId": 8,
    "workoutTargetTypeKey": "heart.rate.lap",
    "displayOrder": 8,
}

_SPACE = r"[\s\u00a0]*"
_TIMES = r"[x×\*]"
_NUM = r"(\d+(?:[.,]\d+)?)"


def pace_to_mps(minutes: int, seconds: int) -> float:
    """Convert min:sec/km pace to meters per second."""
    total = minutes * 60 + seconds
    if total <= 0:
        raise ValueError("pace must be positive")
    return 1000.0 / total


def _parse_number(raw: str) -> float:
    return float(raw.replace(",", ".").replace(" ", "").replace("\u00a0", ""))


def _parse_distance_meters(raw: str) -> float:
    """Parse '1 000', '1000', '1.5' (km when < 100 and no unit) with optional m/km."""
    text = raw.strip().lower().replace("\u00a0", " ")
    has_km = bool(re.search(r"\bkm\b", text))
    has_m = bool(re.search(r"\bm\b", text)) and not has_km
    digits = re.sub(r"[^\d.,]", "", text.replace(" ", ""))
    value = _parse_number(digits)
    if has_km:
        return value * 1000.0
    if has_m:
        return value
    # Bare numbers: ≥100 → meters; otherwise kilometers (e.g. 1.5 → 1500 m)
    if value >= 100:
        return value
    return value * 1000.0


def _parse_duration_seconds(raw: str) -> float:
    text = raw.strip().lower().replace("\u00a0", " ")
    # mm:ss
    mmss = re.fullmatch(r"(\d+)\s*:\s*(\d{1,2})", text)
    if mmss:
        return int(mmss.group(1)) * 60 + int(mmss.group(2))
    # N min / Nmin / N'
    mins = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:min|mins|minutes|mn|')\b", text)
    if mins:
        return _parse_number(mins.group(1)) * 60.0
    # N s / Ns / Nsec
    secs = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:s|sec|secs|seconds)\b", text)
    if secs:
        return _parse_number(secs.group(1))
    # bare number → minutes if small, else seconds (prefer minutes for training notes)
    bare = re.fullmatch(r"(\d+(?:[.,]\d+)?)", text)
    if bare:
        value = _parse_number(bare.group(1))
        return value * 60.0 if value <= 90 else value
    raise ValueError(f"unrecognized duration: {raw}")


def _executable_step(
    *,
    step_order: int,
    step_type: dict[str, Any],
    end_condition: dict[str, Any],
    end_value: float,
    target_type: dict[str, Any] | None = None,
    target_one: float | None = None,
    target_two: float | None = None,
    child_step_id: int | None = None,
    description: str | None = None,
) -> dict[str, Any]:
    step: dict[str, Any] = {
        "type": "ExecutableStepDTO",
        "stepOrder": step_order,
        "stepType": step_type,
        "endCondition": end_condition,
        "endConditionValue": float(end_value),
        "targetType": target_type or TARGET_NONE,
    }
    if target_one is not None:
        step["targetValueOne"] = float(target_one)
    if target_two is not None:
        step["targetValueTwo"] = float(target_two)
    if child_step_id is not None:
        step["childStepId"] = child_step_id
    if description:
        step["description"] = description
    return step


def _repeat_group(
    *,
    step_order: int,
    iterations: int,
    workout_steps: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "type": "RepeatGroupDTO",
        "stepOrder": step_order,
        "stepType": STEP_REPEAT,
        "numberOfIterations": int(iterations),
        "workoutSteps": workout_steps,
        "endCondition": COND_ITERATIONS,
        "endConditionValue": float(iterations),
    }


def _extract_pace_target(text: str) -> tuple[float, float] | None:
    """Return (slower_mps, faster_mps) from '4:00/km' or '4:00–4:05/km'."""
    range_match = re.search(
        r"(\d{1,2})\s*:\s*(\d{2})\s*[–\-—to]+\s*(\d{1,2})\s*:\s*(\d{2})\s*/?\s*km",
        text,
        re.IGNORECASE,
    )
    if range_match:
        a = pace_to_mps(int(range_match.group(1)), int(range_match.group(2)))
        b = pace_to_mps(int(range_match.group(3)), int(range_match.group(4)))
        slower, faster = (a, b) if a <= b else (b, a)
        return slower, faster
    single = re.search(r"(\d{1,2})\s*:\s*(\d{2})\s*/\s*km", text, re.IGNORECASE)
    if single:
        mps = pace_to_mps(int(single.group(1)), int(single.group(2)))
        # ±2 s/km band around the target
        slower = pace_to_mps(int(single.group(1)), int(single.group(2)) + 2)
        faster = mps
        if slower > faster:
            slower, faster = faster, slower
        return slower, faster
    return None


def _extract_hr_ceiling(text: str) -> int | None:
    match = re.search(r"<\s*(\d{2,3})\s*(?:bpm|fc)?", text, re.IGNORECASE)
    if match:
        return int(match.group(1))
    match = re.search(r"(?:max|ceiling)\s*(?:hr|fc)?\s*[:=]?\s*(\d{2,3})", text, re.IGNORECASE)
    if match:
        return int(match.group(1))
    return None


def _targets_from_text(
    text: str,
) -> tuple[dict[str, Any] | None, float | None, float | None]:
    pace = _extract_pace_target(text)
    if pace:
        return TARGET_PACE, pace[0], pace[1]
    hr = _extract_hr_ceiling(text)
    if hr is not None:
        # Lap HR ceiling: keep easy floor at ~60% of ceiling
        return TARGET_HR_LAP, float(max(90, int(hr * 0.6))), float(hr)
    return None, None, None


def _find_warmup_seconds(text: str) -> float | None:
    patterns = [
        rf"(?:[ée]chauf(?:fement)?|warmup|warm[_ -]?up|WU){_SPACE}{_NUM}{_SPACE}"
        rf"(?:min|mins|minutes|mn|')?",
        rf"(?:[ée]chauf(?:fement)?|warmup|warm[_ -]?up)\s*[:=]?\s*{_NUM}",
    ]
    for pat in patterns:
        match = re.search(pat, text, re.IGNORECASE)
        if match:
            return _parse_duration_seconds(match.group(1) + " min")
    return None


def _find_cooldown_seconds(text: str) -> float | None:
    patterns = [
        rf"(?:RC|retour\s+au\s+calme|cooldown|cool[_ -]?down|CD){_SPACE}{_NUM}{_SPACE}"
        rf"(?:min|mins|minutes|mn|')?",
        rf"(?:RC|cooldown|cool[_ -]?down)\s*[:=]?\s*{_NUM}",
    ]
    for pat in patterns:
        match = re.search(pat, text, re.IGNORECASE)
        if match:
            return _parse_duration_seconds(match.group(1) + " min")
    return None


def _find_recovery_seconds(text: str) -> float | None:
    patterns = [
        rf"(?:r[ée]cup(?:[ée]ration)?|recovery|recup|rest){_SPACE}"
        rf"(?:de{_SPACE})?{_NUM}{_SPACE}(?:min|mins|minutes|mn|'|s|sec|secs|seconds)?",
        rf"(?:r[ée]cup(?:[ée]ration)?|recovery)\s*[:=/]\s*{_NUM}",
    ]
    for pat in patterns:
        match = re.search(pat, text, re.IGNORECASE)
        if match:
            unit_tail = text[match.end(1) : match.end(1) + 12]
            raw = match.group(1)
            if re.match(r"^\s*(?:s|sec)", unit_tail, re.IGNORECASE):
                return _parse_duration_seconds(raw + " s")
            return _parse_duration_seconds(raw + " min")
    return None


def _parse_nested_on_off(text: str) -> tuple[int, float, float] | None:
    """Parse '10×30/15' → (10, 30s on, 15s off)."""
    match = re.search(
        rf"(\d+){_SPACE}{_TIMES}{_SPACE}(\d+)\s*/\s*(\d+)",
        text,
        re.IGNORECASE,
    )
    if not match:
        return None
    return int(match.group(1)), float(match.group(2)), float(match.group(3))


def _parse_repeat_block(text: str) -> dict[str, Any] | None:
    """Parse patterns like 5×1 000 m, 4×2 000 m, 4×4 min, 3×8 min, 2×10×30/15."""
    # Nested: 2×10×30/15 (outer × inner × on/off seconds)
    nested = re.search(
        rf"(\d+){_SPACE}{_TIMES}{_SPACE}(\d+){_SPACE}{_TIMES}{_SPACE}"
        rf"(\d+)\s*/\s*(\d+)",
        text,
        re.IGNORECASE,
    )
    if nested:
        outer = int(nested.group(1))
        inner = int(nested.group(2))
        on_s = float(nested.group(3))
        off_s = float(nested.group(4))
        return {
            "kind": "nested_on_off",
            "outer": outer,
            "inner": inner,
            "on_s": on_s,
            "off_s": off_s,
        }

    # Distance repeats: 5×1 000 m / 5x1000m / 4 × 2 km
    dist = re.search(
        rf"(\d+){_SPACE}{_TIMES}{_SPACE}"
        rf"(\d[\d\s.,]*(?:\s*(?:m|km))?)\b",
        text,
        re.IGNORECASE,
    )
    # Time repeats: 4×4 min / 3x8'
    time_rep = re.search(
        rf"(\d+){_SPACE}{_TIMES}{_SPACE}"
        rf"(\d+(?:[.,]\d+)?){_SPACE}(?:min|mins|minutes|mn|')\b",
        text,
        re.IGNORECASE,
    )
    # Prefer explicit time unit when both could match
    if (
        time_rep
        and (
            dist is None
            or time_rep.start() <= (dist.start() if dist else 10**9)
            or re.search(r"min|mn|'", time_rep.group(0), re.IGNORECASE)
        )
        and not re.search(r"\bm\b|\bkm\b", time_rep.group(0), re.IGNORECASE)
    ):
        return {
            "kind": "time",
            "reps": int(time_rep.group(1)),
            "seconds": _parse_duration_seconds(time_rep.group(2) + " min"),
        }

    if dist:
        # Guard: if the capture looks like "4 min" the time branch should have won
        unit_blob = dist.group(2)
        if re.search(r"min|mn|'", unit_blob, re.IGNORECASE):
            return {
                "kind": "time",
                "reps": int(dist.group(1)),
                "seconds": _parse_duration_seconds(unit_blob),
            }
        return {
            "kind": "distance",
            "reps": int(dist.group(1)),
            "meters": _parse_distance_meters(unit_blob),
        }

    on_off = _parse_nested_on_off(text)
    if on_off:
        reps, on_s, off_s = on_off
        return {"kind": "on_off", "reps": reps, "on_s": on_s, "off_s": off_s}
    return None


def _renumber(steps: list[dict[str, Any]], start: int = 1) -> list[dict[str, Any]]:
    order = start
    for step in steps:
        step["stepOrder"] = order
        order += 1
        if step.get("type") == "RepeatGroupDTO":
            child_id = 1
            for child in step.get("workoutSteps") or []:
                child["stepOrder"] = child_id
                if "childStepId" not in child:
                    child["childStepId"] = child_id
                child_id += 1
    return steps


def build_workout_json(session: TrainingPlanSession) -> dict[str, Any]:
    """Build a Garmin Connect workout payload from a training-plan session."""
    focus = (session.focus or "").strip()
    notes = (session.notes or "").strip()
    zones = (session.zones or "").strip()
    blob = "\n".join(part for part in (focus, notes, zones) if part)

    distance_m = session.planned_distance_m
    duration_s = session.planned_duration_s
    is_strength = distance_m is not None and float(distance_m) == 0.0
    sport = SPORT_STRENGTH if is_strength else SPORT_RUNNING

    name = focus or ("Strength" if is_strength else "Run")
    if len(name) > 50:
        name = name[:47] + "…"

    target_type, t1, t2 = _targets_from_text(blob)
    warmup_s = _find_warmup_seconds(blob)
    cooldown_s = _find_cooldown_seconds(blob)
    recovery_s = _find_recovery_seconds(blob) or 90.0
    repeat = _parse_repeat_block(blob)

    steps: list[dict[str, Any]] = []

    if warmup_s:
        steps.append(
            _executable_step(
                step_order=1,
                step_type=STEP_WARMUP,
                end_condition=COND_TIME,
                end_value=warmup_s,
                description="Warmup",
            )
        )

    if repeat:
        kind = repeat["kind"]
        if kind == "nested_on_off":
            # Flatten 2×10×30/15 → 20×(30s on / 15s off) for reliable watch sync.
            child_steps = [
                _executable_step(
                    step_order=1,
                    step_type=STEP_INTERVAL,
                    end_condition=COND_TIME,
                    end_value=repeat["on_s"],
                    target_type=target_type,
                    target_one=t1,
                    target_two=t2,
                    child_step_id=1,
                ),
                _executable_step(
                    step_order=2,
                    step_type=STEP_RECOVERY,
                    end_condition=COND_TIME,
                    end_value=repeat["off_s"],
                    child_step_id=2,
                ),
            ]
            steps.append(
                _repeat_group(
                    step_order=len(steps) + 1,
                    iterations=int(repeat["outer"]) * int(repeat["inner"]),
                    workout_steps=child_steps,
                )
            )
        elif kind == "on_off":
            child_steps = [
                _executable_step(
                    step_order=1,
                    step_type=STEP_INTERVAL,
                    end_condition=COND_TIME,
                    end_value=repeat["on_s"],
                    target_type=target_type,
                    target_one=t1,
                    target_two=t2,
                    child_step_id=1,
                ),
                _executable_step(
                    step_order=2,
                    step_type=STEP_RECOVERY,
                    end_condition=COND_TIME,
                    end_value=repeat["off_s"],
                    child_step_id=2,
                ),
            ]
            steps.append(
                _repeat_group(
                    step_order=len(steps) + 1,
                    iterations=repeat["reps"],
                    workout_steps=child_steps,
                )
            )
        elif kind == "distance":
            child_steps = [
                _executable_step(
                    step_order=1,
                    step_type=STEP_INTERVAL,
                    end_condition=COND_DISTANCE,
                    end_value=repeat["meters"],
                    target_type=target_type,
                    target_one=t1,
                    target_two=t2,
                    child_step_id=1,
                ),
                _executable_step(
                    step_order=2,
                    step_type=STEP_RECOVERY,
                    end_condition=COND_TIME,
                    end_value=recovery_s,
                    child_step_id=2,
                ),
            ]
            steps.append(
                _repeat_group(
                    step_order=len(steps) + 1,
                    iterations=repeat["reps"],
                    workout_steps=child_steps,
                )
            )
        elif kind == "time":
            child_steps = [
                _executable_step(
                    step_order=1,
                    step_type=STEP_INTERVAL,
                    end_condition=COND_TIME,
                    end_value=repeat["seconds"],
                    target_type=target_type,
                    target_one=t1,
                    target_two=t2,
                    child_step_id=1,
                ),
                _executable_step(
                    step_order=2,
                    step_type=STEP_RECOVERY,
                    end_condition=COND_TIME,
                    end_value=recovery_s,
                    child_step_id=2,
                ),
            ]
            steps.append(
                _repeat_group(
                    step_order=len(steps) + 1,
                    iterations=repeat["reps"],
                    workout_steps=child_steps,
                )
            )
    else:
        # Single-step fallback: use planned duration or distance
        if duration_s and float(duration_s) > 0:
            steps.append(
                _executable_step(
                    step_order=len(steps) + 1,
                    step_type=STEP_INTERVAL if not is_strength else STEP_INTERVAL,
                    end_condition=COND_TIME,
                    end_value=float(duration_s),
                    target_type=target_type,
                    target_one=t1,
                    target_two=t2,
                    description=focus or None,
                )
            )
        elif distance_m and float(distance_m) > 0:
            steps.append(
                _executable_step(
                    step_order=len(steps) + 1,
                    step_type=STEP_INTERVAL,
                    end_condition=COND_DISTANCE,
                    end_value=float(distance_m),
                    target_type=target_type,
                    target_one=t1,
                    target_two=t2,
                    description=focus or None,
                )
            )
        else:
            # Open/main step — 30 min default so the watch still gets a workout
            steps.append(
                _executable_step(
                    step_order=len(steps) + 1,
                    step_type=STEP_INTERVAL,
                    end_condition=COND_TIME,
                    end_value=1800.0,
                    target_type=target_type,
                    target_one=t1,
                    target_two=t2,
                    description=focus or "Session",
                )
            )

    if cooldown_s:
        steps.append(
            _executable_step(
                step_order=len(steps) + 1,
                step_type=STEP_COOLDOWN,
                end_condition=COND_TIME,
                end_value=cooldown_s,
                description="Cooldownoldown",
            )
        )

    steps = _renumber(steps)

    workout: dict[str, Any] = {
        "workoutName": name,
        "description": notes[:500] if notes else None,
        "sportType": sport,
        "workoutProvider": "Cadence",
        "workoutSourceId": f"cadence-session-{session.id}",
        "workoutSegments": [
            {
                "segmentOrder": 1,
                "sportType": sport,
                "workoutSteps": steps,
            }
        ],
    }
    if duration_s and float(duration_s) > 0:
        workout["estimatedDurationInSecs"] = int(float(duration_s))
    if distance_m is not None and float(distance_m) > 0:
        workout["estimatedDistanceInMeters"] = float(distance_m)

    # Drop null description for cleaner payloads
    if workout.get("description") is None:
        workout.pop("description", None)
    return workout


__all__ = [
    "build_workout_json",
    "pace_to_mps",
    "_parse_repeat_block",
    "_extract_pace_target",
    "_extract_hr_ceiling",
    "_find_warmup_seconds",
    "_find_cooldown_seconds",
    "_parse_distance_meters",
]
