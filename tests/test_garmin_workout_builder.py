"""Unit tests for Garmin structured workout JSON parsing/building."""

from __future__ import annotations

from app.models.training_plan import TrainingPlanSession
from app.services.garmin_workout_builder import (
    _extract_hr_ceiling,
    _extract_pace_target,
    _find_cooldown_seconds,
    _find_warmup_seconds,
    _parse_distance_meters,
    _parse_repeat_block,
    build_workout_json,
    pace_to_mps,
)


def _session(**kwargs: object) -> TrainingPlanSession:
    defaults: dict[str, object] = {
        "id": 1,
        "plan_id": 1,
        "week_number": 1,
        "day_of_week": 2,
        "focus": "Easy",
        "planned_distance_m": 8000.0,
        "planned_duration_s": 2700.0,
        "zones": "Z2",
        "notes": None,
    }
    defaults.update(kwargs)
    return TrainingPlanSession(**defaults)  # type: ignore[arg-type]


def test_pace_to_mps() -> None:
    assert abs(pace_to_mps(4, 0) - (1000 / 240)) < 1e-9


def test_parse_distance_meters() -> None:
    assert _parse_distance_meters("1 000") == 1000.0
    assert _parse_distance_meters("1 000 m") == 1000.0
    assert _parse_distance_meters("2 km") == 2000.0
    assert _parse_distance_meters("1.5") == 1500.0


def test_parse_repeat_distance() -> None:
    block = _parse_repeat_block("5×1 000 m récup 90s")
    assert block is not None
    assert block["kind"] == "distance"
    assert block["reps"] == 5
    assert block["meters"] == 1000.0


def test_parse_repeat_time() -> None:
    block = _parse_repeat_block("4×4 min @ 4:00–4:05/km")
    assert block is not None
    assert block["kind"] == "time"
    assert block["reps"] == 4
    assert block["seconds"] == 240.0


def test_parse_nested_on_off() -> None:
    block = _parse_repeat_block("2×10×30/15")
    assert block is not None
    assert block["kind"] == "nested_on_off"
    assert block["outer"] == 2
    assert block["inner"] == 10
    assert block["on_s"] == 30.0
    assert block["off_s"] == 15.0


def test_warmup_cooldown_hr_pace() -> None:
    text = "Échauf 15 min · 5×1 000 m · RC 10 min · <150 bpm · 4:00/km"
    assert _find_warmup_seconds(text) == 900.0
    assert _find_cooldown_seconds(text) == 600.0
    assert _extract_hr_ceiling(text) == 150
    pace = _extract_pace_target(text)
    assert pace is not None
    slower, faster = pace
    assert slower <= faster


def test_build_interval_workout() -> None:
    session = _session(
        focus="VO2",
        notes="Échauf 15 min. 5×1 000 m récup 2 min. RC 10 min. 4:00–4:05/km",
        planned_distance_m=10000.0,
        planned_duration_s=3600.0,
    )
    workout = build_workout_json(session)
    assert workout["sportType"]["sportTypeKey"] == "running"
    steps = workout["workoutSegments"][0]["workoutSteps"]
    assert steps[0]["stepType"]["stepTypeKey"] == "warmup"
    assert steps[0]["endConditionValue"] == 900.0
    assert any(s.get("type") == "RepeatGroupDTO" for s in steps)
    repeat = next(s for s in steps if s.get("type") == "RepeatGroupDTO")
    assert repeat["numberOfIterations"] == 5
    assert steps[-1]["stepType"]["stepTypeKey"] == "cooldown"


def test_build_nested_on_off_flattens() -> None:
    session = _session(focus="Short hills", notes="2×10×30/15", planned_distance_m=5000.0)
    workout = build_workout_json(session)
    steps = workout["workoutSegments"][0]["workoutSteps"]
    repeat = next(s for s in steps if s.get("type") == "RepeatGroupDTO")
    assert repeat["numberOfIterations"] == 20


def test_strength_when_zero_distance() -> None:
    session = _session(
        focus="Gym",
        planned_distance_m=0.0,
        planned_duration_s=2400.0,
        notes="Full body",
    )
    workout = build_workout_json(session)
    assert workout["sportType"]["sportTypeKey"] == "strength_training"


def test_single_step_fallback() -> None:
    session = _session(focus="Easy aerobic", notes="Keep it conversational", zones="Z2")
    workout = build_workout_json(session)
    steps = workout["workoutSegments"][0]["workoutSteps"]
    assert len(steps) == 1
    assert steps[0]["type"] == "ExecutableStepDTO"
    assert steps[0]["endCondition"]["conditionTypeKey"] == "time"
