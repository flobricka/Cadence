"""MCP tool handlers — read tools always; write tools opt-in via MCP_WRITE_ENABLED."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings, get_settings
from app.models.activity import Activity
from app.models.daily_health import DailyHealth
from app.models.mcp_token import McpToken
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from app.schemas.activity import ActivityDetail, ActivityStreamOut, ActivitySummary
from app.schemas.analytics import DaySquareOut, HeatmapOut
from app.schemas.coaching import AiProposalCreate, AiProposalOut, ProposedSessionChange
from app.schemas.prs import EffortOut, PRReportOut
from app.schemas.training_plan import TrainingPlanOut
from app.services.coaching import CoachingError, create_proposal
from app.services.garmin_push import GarminPushError, push_session_by_id, push_week
from app.services.heatmap import build_heatmap
from app.services.mcp_tokens import McpScopeError, require_scope
from app.services.parsing import normalize_sport
from app.services.prs import compute_prs

WRITE_DISABLED_MESSAGE = "MCP write tools are disabled"


class McpWriteDisabledError(Exception):
    """Raised when a write tool is invoked while MCP_WRITE_ENABLED is false."""

    def __init__(self, detail: str = WRITE_DISABLED_MESSAGE) -> None:
        self.detail = detail
        super().__init__(detail)


TOOL_CATALOG: list[dict[str, Any]] = [
    {
        "name": "list_activities",
        "description": (
            "List training activities with optional sport and date-range filters. "
            "Requires scope read:activities."
        ),
        "required_scope": "read:activities",
        "inputSchema": {
            "type": "object",
            "properties": {
                "sport": {"type": "string", "description": "Sport filter (e.g. running)"},
                "date_from": {
                    "type": "string",
                    "format": "date-time",
                    "description": "Inclusive start of start_time window (ISO-8601)",
                },
                "date_to": {
                    "type": "string",
                    "format": "date-time",
                    "description": "Inclusive end of start_time window (ISO-8601)",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 100,
                    "default": 25,
                    "description": "Max activities to return",
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "get_activity",
        "description": (
            "Fetch a single activity summary plus splits/streams metadata. "
            "Requires scope read:activities."
        ),
        "required_scope": "read:activities",
        "inputSchema": {
            "type": "object",
            "properties": {
                "activity_id": {"type": "integer", "minimum": 1},
            },
            "required": ["activity_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_prs",
        "description": (
            "All-time PRs, current benchmarks, and 2027 pace gaps for 5K/10K/HM. "
            "Requires scope read:prs."
        ),
        "required_scope": "read:prs",
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
    },
    {
        "name": "get_heatmap",
        "description": (
            "Annual training heatmap with current/longest streaks and quiet weeks. "
            "Requires scope read:activities."
        ),
        "required_scope": "read:activities",
        "inputSchema": {
            "type": "object",
            "properties": {
                "year": {"type": "integer", "minimum": 2000, "maximum": 2100},
            },
            "required": ["year"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_training_plan",
        "description": (
            "Active training plan and its sessions (falls back to most recent plan). "
            "Requires scope read:plans."
        ),
        "required_scope": "read:plans",
        "inputSchema": {
            "type": "object",
            "properties": {
                "plan_id": {
                    "type": "integer",
                    "minimum": 1,
                    "description": "Optional plan id; omit for the active plan",
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "get_daily_health",
        "description": (
            "Recent daily health metrics (VO2max, HRV, sleep, Body Battery, RHR) "
            "for a date range. Requires scope read:health."
        ),
        "required_scope": "read:health",
        "inputSchema": {
            "type": "object",
            "properties": {
                "date_from": {
                    "type": "string",
                    "format": "date",
                    "description": "Inclusive start day (YYYY-MM-DD)",
                },
                "date_to": {
                    "type": "string",
                    "format": "date",
                    "description": "Inclusive end day (YYYY-MM-DD)",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 366,
                    "default": 30,
                },
            },
            "additionalProperties": False,
        },
    },
]

WRITE_TOOL_CATALOG: list[dict[str, Any]] = [
    {
        "name": "update_activity",
        "description": (
            "Update an activity's title, notes, and/or sport. "
            "Requires scope write:activities. Opt-in via MCP_WRITE_ENABLED."
        ),
        "required_scope": "write:activities",
        "write": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "activity_id": {"type": "integer", "minimum": 1},
                "title": {
                    "type": "string",
                    "maxLength": 200,
                    "description": "New title (max 200 characters)",
                },
                "notes": {
                    "type": ["string", "null"],
                    "description": "New notes, or null to clear",
                },
                "sport": {
                    "type": "string",
                    "description": "Sport label (normalized via Cadence sport map)",
                },
            },
            "required": ["activity_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "create_coaching_proposal",
        "description": (
            "Create a pending review-before-apply coaching proposal "
            "(never auto-applies). Requires scope write:coaching. "
            "Opt-in via MCP_WRITE_ENABLED."
        ),
        "required_scope": "write:coaching",
        "write": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "minLength": 1, "maxLength": 255},
                "summary": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Short summary shown in the review UI",
                },
                "rationale": {
                    "type": "string",
                    "minLength": 1,
                    "description": "Reason / rationale for the proposal",
                },
                "evidence": {
                    "type": "array",
                    "items": {"type": "object"},
                    "description": "Evidence items (type, label, detail, value, ...)",
                },
                "proposed_changes": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "session_id": {"type": "integer"},
                            "before": {"type": "object"},
                            "after": {"type": "object"},
                        },
                        "required": ["session_id"],
                    },
                    "description": "Session patches; applied only after human accept",
                },
                "training_plan_id": {
                    "type": "integer",
                    "minimum": 1,
                    "description": "Optional plan this proposal targets",
                },
            },
            "required": ["title", "summary", "rationale"],
            "additionalProperties": False,
        },
    },
    {
        "name": "upsert_training_plan",
        "description": (
            "Create or replace the active training plan (name, goal, dates, weeks/"
            "sessions). Requires scope write:plans. Opt-in via MCP_WRITE_ENABLED."
        ),
        "required_scope": "write:plans",
        "write": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "minLength": 1, "maxLength": 128},
                "goal": {
                    "type": "string",
                    "description": "Goal / target text stored as plan description",
                },
                "start_date": {
                    "type": "string",
                    "format": "date",
                    "description": "Plan start date (YYYY-MM-DD)",
                },
                "end_date": {
                    "type": "string",
                    "format": "date",
                    "description": "Optional plan end date (YYYY-MM-DD)",
                },
                "weeks": {
                    "type": "array",
                    "minItems": 1,
                    "items": {
                        "type": "object",
                        "properties": {
                            "week_number": {"type": "integer", "minimum": 1},
                            "focus": {"type": "string"},
                            "target_km": {"type": "number", "minimum": 0},
                            "target_zones": {"type": "string"},
                            "sessions": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "day_of_week": {
                                            "type": "integer",
                                            "minimum": 1,
                                            "maximum": 7,
                                            "description": "1=Mon … 7=Sun",
                                        },
                                        "focus": {"type": "string"},
                                        "target_km": {"type": "number", "minimum": 0},
                                        "target_zones": {"type": "string"},
                                        "planned_duration_s": {
                                            "type": "number",
                                            "minimum": 0,
                                        },
                                        "notes": {"type": "string"},
                                    },
                                    "additionalProperties": False,
                                },
                            },
                        },
                        "required": ["week_number"],
                        "additionalProperties": False,
                    },
                },
            },
            "required": ["name", "start_date", "weeks"],
            "additionalProperties": False,
        },
    },
    {
        "name": "push_session_to_garmin",
        "description": (
            "Push one training-plan session to Garmin Connect as a structured "
            "workout and schedule it on the session date (syncs to the watch). "
            "Requires scope write:plans. Opt-in via MCP_WRITE_ENABLED."
        ),
        "required_scope": "write:plans",
        "write": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "session_id": {"type": "integer", "minimum": 1},
            },
            "required": ["session_id"],
            "additionalProperties": False,
        },
    },
    {
        "name": "push_week_to_garmin",
        "description": (
            "Push every session in a training-plan week to Garmin Connect "
            "(upload + schedule). Requires scope write:plans. "
            "Opt-in via MCP_WRITE_ENABLED."
        ),
        "required_scope": "write:plans",
        "write": True,
        "inputSchema": {
            "type": "object",
            "properties": {
                "week_number": {"type": "integer", "minimum": 1},
                "plan_id": {
                    "type": "integer",
                    "minimum": 1,
                    "description": "Optional plan id; omit for the active plan",
                },
            },
            "required": ["week_number"],
            "additionalProperties": False,
        },
    },
]

_READ_TOOLS_BY_NAME = {tool["name"]: tool for tool in TOOL_CATALOG}
_WRITE_TOOLS_BY_NAME = {tool["name"]: tool for tool in WRITE_TOOL_CATALOG}
_TOOLS_BY_NAME = {**_READ_TOOLS_BY_NAME, **_WRITE_TOOLS_BY_NAME}
WRITE_TOOL_NAMES = frozenset(_WRITE_TOOLS_BY_NAME)


def _public_tool(tool: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": tool["name"],
        "description": tool["description"],
        "inputSchema": tool["inputSchema"],
    }


def list_tools_for_mcp(settings: Settings | None = None) -> list[dict[str, Any]]:
    """Public tools/list payload — names, descriptions, schemas only (no scopes)."""
    cfg = settings or get_settings()
    tools = [_public_tool(tool) for tool in TOOL_CATALOG]
    if cfg.mcp_write_enabled:
        tools.extend(_public_tool(tool) for tool in WRITE_TOOL_CATALOG)
    return tools


def _parse_datetime(value: object, *, field: str) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str):
        raise ValueError(f"{field} must be an ISO-8601 datetime string")
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(text)
    except ValueError as exc:
        raise ValueError(f"{field} must be an ISO-8601 datetime string") from exc


def _parse_date(value: object, *, field: str) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    if not isinstance(value, str):
        raise ValueError(f"{field} must be a YYYY-MM-DD date string")
    try:
        return date.fromisoformat(value.strip()[:10])
    except ValueError as exc:
        raise ValueError(f"{field} must be a YYYY-MM-DD date string") from exc


def _args(arguments: dict[str, Any] | None) -> dict[str, Any]:
    return dict(arguments or {})


async def _list_activities(db: AsyncSession, arguments: dict[str, Any] | None) -> dict[str, Any]:
    args = _args(arguments)
    limit = int(args.get("limit") or 25)
    if limit < 1 or limit > 100:
        raise ValueError("limit must be between 1 and 100")
    sport = args.get("sport")
    date_from = _parse_datetime(args.get("date_from"), field="date_from")
    date_to = _parse_datetime(args.get("date_to"), field="date_to")

    filters = []
    if sport:
        filters.append(Activity.sport == str(sport))
    if date_from is not None:
        filters.append(Activity.start_time >= date_from)
    if date_to is not None:
        filters.append(Activity.start_time <= date_to)

    count_stmt = select(func.count()).select_from(Activity)
    list_stmt = select(Activity).order_by(Activity.start_time.desc()).limit(limit)
    for f in filters:
        count_stmt = count_stmt.where(f)
        list_stmt = list_stmt.where(f)

    total = int((await db.execute(count_stmt)).scalar_one())
    rows = list((await db.execute(list_stmt)).scalars().all())
    return {
        "items": [ActivitySummary.model_validate(r).model_dump(mode="json") for r in rows],
        "total": total,
        "limit": limit,
    }


async def _get_activity(db: AsyncSession, arguments: dict[str, Any] | None) -> dict[str, Any]:
    args = _args(arguments)
    activity_id = args.get("activity_id")
    if not isinstance(activity_id, int) or isinstance(activity_id, bool) or activity_id < 1:
        raise ValueError("activity_id must be a positive integer")

    stmt = (
        select(Activity)
        .options(selectinload(Activity.stream))
        .where(Activity.id == activity_id)
    )
    activity = (await db.execute(stmt)).scalar_one_or_none()
    if activity is None:
        raise LookupError(f"Activity {activity_id} not found")

    detail = ActivityDetail.model_validate(activity)
    if activity.stream is not None:
        # Expose splits + stream metadata; omit raw dense series payloads for MCP.
        stream = ActivityStreamOut.model_validate(activity.stream)
        detail.stream = ActivityStreamOut(
            splits=stream.splits,
            series=None,
            sample_count=stream.sample_count,
        )
    payload = detail.model_dump(mode="json")
    payload["streams_metadata"] = {
        "has_streams": activity.has_streams,
        "sample_count": activity.stream.sample_count if activity.stream else None,
        "split_count": len(activity.stream.splits or []) if activity.stream else 0,
        "series_keys": sorted((activity.stream.series or {}).keys()) if activity.stream else [],
    }
    return payload


async def _get_prs(db: AsyncSession, settings: Settings) -> dict[str, Any]:
    report = await compute_prs(db, settings)
    out = PRReportOut(
        efforts=[EffortOut.model_validate(e, from_attributes=True) for e in report.efforts],
        longest_run=EffortOut.model_validate(report.longest_run, from_attributes=True),
        biggest_climb=EffortOut.model_validate(report.biggest_climb, from_attributes=True),
        targets={
            "5K": settings.target_5k_seconds,
            "10K": settings.target_10k_seconds,
            "Half Marathon": settings.target_hm_seconds,
        },
    )
    return out.model_dump(mode="json")


async def _get_heatmap(db: AsyncSession, arguments: dict[str, Any] | None) -> dict[str, Any]:
    args = _args(arguments)
    year = args.get("year")
    if not isinstance(year, int) or isinstance(year, bool) or year < 2000 or year > 2100:
        raise ValueError("year must be an integer between 2000 and 2100")
    today = date.today() if year == date.today().year else date(year, 12, 31)
    report = await build_heatmap(db, year, today=today)
    out = HeatmapOut(
        year=report.year,
        days=[DaySquareOut.model_validate(d, from_attributes=True) for d in report.days],
        current_streak=report.current_streak,
        longest_streak=report.longest_streak,
        quiet_weeks=report.quiet_weeks,
        total_distance_m=report.total_distance_m,
        total_duration_s=report.total_duration_s,
        total_activities=report.total_activities,
    )
    return out.model_dump(mode="json")


async def _get_training_plan(
    db: AsyncSession, arguments: dict[str, Any] | None
) -> dict[str, Any]:
    args = _args(arguments)
    plan_id = args.get("plan_id")
    if plan_id is not None:
        if not isinstance(plan_id, int) or isinstance(plan_id, bool) or plan_id < 1:
            raise ValueError("plan_id must be a positive integer")
        stmt = (
            select(TrainingPlan)
            .options(selectinload(TrainingPlan.sessions))
            .where(TrainingPlan.id == plan_id)
        )
        plan = (await db.execute(stmt)).scalar_one_or_none()
        if plan is None:
            raise LookupError(f"Training plan {plan_id} not found")
        return TrainingPlanOut.model_validate(plan).model_dump(mode="json")

    active_stmt = (
        select(TrainingPlan)
        .options(selectinload(TrainingPlan.sessions))
        .where(TrainingPlan.status == "active")
        .order_by(TrainingPlan.start_date.desc().nullslast(), TrainingPlan.id.desc())
        .limit(1)
    )
    plan = (await db.execute(active_stmt)).scalar_one_or_none()
    if plan is None:
        fallback = (
            select(TrainingPlan)
            .options(selectinload(TrainingPlan.sessions))
            .order_by(TrainingPlan.start_date.desc().nullslast(), TrainingPlan.id.desc())
            .limit(1)
        )
        plan = (await db.execute(fallback)).scalar_one_or_none()
    if plan is None:
        return {"plan": None, "detail": "No training plan found"}
    return TrainingPlanOut.model_validate(plan).model_dump(mode="json")


async def _get_daily_health(
    db: AsyncSession, arguments: dict[str, Any] | None
) -> dict[str, Any]:
    args = _args(arguments)
    date_from = _parse_date(args.get("date_from"), field="date_from")
    date_to = _parse_date(args.get("date_to"), field="date_to")
    limit = int(args.get("limit") or 30)
    if limit < 1 or limit > 366:
        raise ValueError("limit must be between 1 and 366")

    stmt = select(DailyHealth).order_by(DailyHealth.day.desc()).limit(limit)
    if date_from is not None:
        stmt = stmt.where(DailyHealth.day >= date_from)
    if date_to is not None:
        stmt = stmt.where(DailyHealth.day <= date_to)

    rows = list((await db.execute(stmt)).scalars().all())
    items = [
        {
            "day": row.day.isoformat(),
            "vo2max": row.vo2max,
            "hrv": row.hrv,
            "sleep_seconds": row.sleep_seconds,
            "body_battery": row.body_battery,
            "resting_hr": row.resting_hr,
            "steps": row.steps,
            "stress": row.stress,
        }
        for row in rows
    ]
    return {"items": items, "count": len(items)}


def _require_positive_int(value: object, *, field: str) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value < 1:
        raise ValueError(f"{field} must be a positive integer")
    return value


def _require_str(
    value: object,
    *,
    field: str,
    max_length: int | None = None,
) -> str:
    if value is None:
        raise ValueError(f"{field} is required")
    if not isinstance(value, str):
        raise ValueError(f"{field} must be a string")
    text = value.strip()
    if not text:
        raise ValueError(f"{field} must be non-empty")
    if max_length is not None and len(text) > max_length:
        raise ValueError(f"{field} must be at most {max_length} characters")
    return text


async def _update_activity(db: AsyncSession, arguments: dict[str, Any] | None) -> dict[str, Any]:
    args = _args(arguments)
    activity_id = _require_positive_int(args.get("activity_id"), field="activity_id")
    has_title = "title" in args
    has_notes = "notes" in args
    has_sport = "sport" in args
    if not (has_title or has_notes or has_sport):
        raise ValueError("at least one of title, notes, or sport is required")

    activity = await db.get(Activity, activity_id)
    if activity is None:
        raise LookupError(f"Activity {activity_id} not found")

    if has_title:
        activity.title = _require_str(args["title"], field="title", max_length=200)

    if has_notes:
        notes_val = args["notes"]
        if notes_val is not None and not isinstance(notes_val, str):
            raise ValueError("notes must be a string or null")
        activity.notes = notes_val

    if has_sport:
        sport_raw = args["sport"]
        if not isinstance(sport_raw, str) or not sport_raw.strip():
            raise ValueError("sport must be a non-empty string")
        activity.sport = normalize_sport(sport_raw)

    await db.flush()
    await db.refresh(activity)
    return ActivitySummary.model_validate(activity).model_dump(mode="json")


async def _create_coaching_proposal(
    db: AsyncSession,
    token: McpToken,
    arguments: dict[str, Any] | None,
) -> dict[str, Any]:
    args = _args(arguments)
    title = _require_str(args.get("title"), field="title", max_length=255)
    summary = _require_str(args.get("summary"), field="summary")
    rationale = _require_str(args.get("rationale"), field="rationale")

    evidence = args.get("evidence", [])
    if evidence is None:
        evidence = []
    if not isinstance(evidence, list):
        raise ValueError("evidence must be an array")
    for item in evidence:
        if not isinstance(item, dict):
            raise ValueError("evidence items must be objects")

    raw_changes = args.get("proposed_changes", [])
    if raw_changes is None:
        raw_changes = []
    if not isinstance(raw_changes, list):
        raise ValueError("proposed_changes must be an array")

    changes: list[ProposedSessionChange] = []
    for item in raw_changes:
        if not isinstance(item, dict):
            raise ValueError("proposed_changes items must be objects")
        session_id = item.get("session_id")
        if not isinstance(session_id, int) or isinstance(session_id, bool):
            raise ValueError("proposed_changes require integer session_id")
        before = item.get("before") or {}
        after = item.get("after") or {}
        if not isinstance(before, dict) or not isinstance(after, dict):
            raise ValueError("proposed_changes before/after must be objects")
        changes.append(
            ProposedSessionChange(session_id=session_id, before=before, after=after)
        )

    training_plan_id = args.get("training_plan_id")
    if training_plan_id is not None:
        training_plan_id = _require_positive_int(
            training_plan_id, field="training_plan_id"
        )

    user = token.user
    if user is None:
        raise LookupError("MCP token has no associated user")

    body = AiProposalCreate(
        training_plan_id=training_plan_id,
        title=title,
        summary=summary,
        reason=rationale,
        evidence=list(evidence),
        proposed_changes=changes,
    )
    try:
        proposal = await create_proposal(db, user, body)
    except CoachingError as exc:
        if exc.status_code == 404:
            raise LookupError(exc.detail) from exc
        raise ValueError(exc.detail) from exc

    await db.flush()
    return AiProposalOut.model_validate(proposal).model_dump(mode="json")


def _session_from_week_payload(
    *,
    week_number: int,
    week_focus: str | None,
    week_target_zones: str | None,
    session_payload: dict[str, Any],
) -> TrainingPlanSession:
    day_of_week = session_payload.get("day_of_week")
    if day_of_week is not None and (
        not isinstance(day_of_week, int)
        or isinstance(day_of_week, bool)
        or day_of_week < 1
        or day_of_week > 7
    ):
        raise ValueError("day_of_week must be an integer from 1 (Mon) to 7 (Sun)")

    focus = session_payload.get("focus")
    if focus is None:
        focus = week_focus
    if focus is not None and not isinstance(focus, str):
        raise ValueError("session focus must be a string")

    target_km = session_payload.get("target_km")
    if target_km is not None:
        if not isinstance(target_km, (int, float)) or isinstance(target_km, bool):
            raise ValueError("target_km must be a number")
        if float(target_km) < 0:
            raise ValueError("target_km must be >= 0")
        planned_distance_m = float(target_km) * 1000.0
    else:
        planned_distance_m = None

    zones = session_payload.get("target_zones")
    if zones is None:
        zones = week_target_zones
    if zones is not None and not isinstance(zones, str):
        raise ValueError("target_zones must be a string")

    duration = session_payload.get("planned_duration_s")
    if duration is not None:
        if not isinstance(duration, (int, float)) or isinstance(duration, bool):
            raise ValueError("planned_duration_s must be a number")
        if float(duration) < 0:
            raise ValueError("planned_duration_s must be >= 0")
        planned_duration_s = float(duration)
    else:
        planned_duration_s = None

    notes = session_payload.get("notes")
    if notes is not None and not isinstance(notes, str):
        raise ValueError("session notes must be a string")

    return TrainingPlanSession(
        week_number=week_number,
        day_of_week=day_of_week,
        focus=focus.strip() if isinstance(focus, str) else focus,
        planned_distance_m=planned_distance_m,
        planned_duration_s=planned_duration_s,
        zones=zones.strip() if isinstance(zones, str) else zones,
        notes=notes,
    )


async def _upsert_training_plan(
    db: AsyncSession, arguments: dict[str, Any] | None
) -> dict[str, Any]:
    args = _args(arguments)
    name = _require_str(args.get("name"), field="name", max_length=128)

    goal = args.get("goal")
    if goal is not None and not isinstance(goal, str):
        raise ValueError("goal must be a string")
    description = goal.strip() if isinstance(goal, str) else None
    if description == "":
        description = None

    start = _parse_date(args.get("start_date"), field="start_date")
    if start is None:
        raise ValueError("start_date is required")
    end = _parse_date(args.get("end_date"), field="end_date")
    if end is not None and end < start:
        raise ValueError("end_date must be on or after start_date")

    weeks = args.get("weeks")
    if not isinstance(weeks, list) or not weeks:
        raise ValueError("weeks must be a non-empty array")

    sessions: list[TrainingPlanSession] = []
    seen_weeks: set[int] = set()
    for week in weeks:
        if not isinstance(week, dict):
            raise ValueError("weeks items must be objects")
        week_number = week.get("week_number")
        if (
            not isinstance(week_number, int)
            or isinstance(week_number, bool)
            or week_number < 1
        ):
            raise ValueError("week_number must be a positive integer")
        if week_number in seen_weeks:
            raise ValueError(f"duplicate week_number: {week_number}")
        seen_weeks.add(week_number)

        week_focus = week.get("focus")
        if week_focus is not None and not isinstance(week_focus, str):
            raise ValueError("week focus must be a string")

        week_target_km = week.get("target_km")
        if week_target_km is not None:
            if not isinstance(week_target_km, (int, float)) or isinstance(
                week_target_km, bool
            ):
                raise ValueError("week target_km must be a number")
            if float(week_target_km) < 0:
                raise ValueError("week target_km must be >= 0")

        week_target_zones = week.get("target_zones")
        if week_target_zones is not None and not isinstance(week_target_zones, str):
            raise ValueError("week target_zones must be a string")

        week_sessions = week.get("sessions")
        if week_sessions is None:
            week_sessions = []
        if not isinstance(week_sessions, list):
            raise ValueError("week sessions must be an array")

        if week_sessions:
            for session_payload in week_sessions:
                if not isinstance(session_payload, dict):
                    raise ValueError("session items must be objects")
                sessions.append(
                    _session_from_week_payload(
                        week_number=week_number,
                        week_focus=week_focus,
                        week_target_zones=week_target_zones,
                        session_payload=session_payload,
                    )
                )
        else:
            # Week metadata only — store a single placeholder session for the week.
            sessions.append(
                TrainingPlanSession(
                    week_number=week_number,
                    day_of_week=None,
                    focus=week_focus.strip() if isinstance(week_focus, str) else week_focus,
                    planned_distance_m=(
                        float(week_target_km) * 1000.0
                        if week_target_km is not None
                        else None
                    ),
                    zones=(
                        week_target_zones.strip()
                        if isinstance(week_target_zones, str)
                        else week_target_zones
                    ),
                )
            )

    if end is None and sessions:
        max_week = max(s.week_number for s in sessions)
        end = start + timedelta(days=(max_week * 7) - 1)

    active_stmt = (
        select(TrainingPlan)
        .options(selectinload(TrainingPlan.sessions))
        .where(TrainingPlan.status == "active")
        .order_by(TrainingPlan.start_date.desc().nullslast(), TrainingPlan.id.desc())
    )
    active_plans = list((await db.execute(active_stmt)).scalars().all())

    if active_plans:
        plan = active_plans[0]
        for extra in active_plans[1:]:
            extra.status = "archived"
        plan.name = name
        plan.description = description
        plan.start_date = start
        plan.end_date = end
        plan.status = "active"
        plan.sessions = sessions
    else:
        plan = TrainingPlan(
            name=name,
            description=description,
            start_date=start,
            end_date=end,
            status="active",
            sessions=sessions,
        )
        db.add(plan)

    await db.flush()
    await db.refresh(plan, attribute_names=["sessions"])
    # Re-load with ordering for a stable summary payload.
    loaded = (
        await db.execute(
            select(TrainingPlan)
            .options(selectinload(TrainingPlan.sessions))
            .where(TrainingPlan.id == plan.id)
        )
    ).scalar_one()
    return TrainingPlanOut.model_validate(loaded).model_dump(mode="json")


async def _push_session_to_garmin(
    db: AsyncSession, arguments: dict[str, Any] | None
) -> dict[str, Any]:
    args = _args(arguments)
    session_id = args.get("session_id")
    if not isinstance(session_id, int) or isinstance(session_id, bool) or session_id < 1:
        raise ValueError("session_id must be a positive integer")
    try:
        result = await push_session_by_id(db, session_id)
    except GarminPushError as exc:
        raise ValueError(exc.detail) from exc
    return result.to_dict()


async def _push_week_to_garmin(
    db: AsyncSession, arguments: dict[str, Any] | None
) -> dict[str, Any]:
    args = _args(arguments)
    week_number = args.get("week_number")
    if (
        not isinstance(week_number, int)
        or isinstance(week_number, bool)
        or week_number < 1
    ):
        raise ValueError("week_number must be a positive integer")
    plan_id = args.get("plan_id")
    if plan_id is not None and (
        not isinstance(plan_id, int) or isinstance(plan_id, bool) or plan_id < 1
    ):
        raise ValueError("plan_id must be a positive integer")
    try:
        return await push_week(db, plan_id=plan_id, week_number=week_number)
    except GarminPushError as exc:
        raise ValueError(exc.detail) from exc


async def call_tool(
    db: AsyncSession,
    token: McpToken,
    *,
    name: str,
    arguments: dict[str, Any] | None = None,
    settings: Settings | None = None,
) -> dict[str, Any]:
    cfg = settings or get_settings()

    if name in WRITE_TOOL_NAMES and not cfg.mcp_write_enabled:
        raise McpWriteDisabledError()

    tool = _TOOLS_BY_NAME.get(name)
    if tool is None:
        raise LookupError(f"Unknown tool: {name}")

    require_scope(token, tool["required_scope"])

    if name == "list_activities":
        return await _list_activities(db, arguments)
    if name == "get_activity":
        return await _get_activity(db, arguments)
    if name == "get_prs":
        return await _get_prs(db, cfg)
    if name == "get_heatmap":
        return await _get_heatmap(db, arguments)
    if name == "get_training_plan":
        return await _get_training_plan(db, arguments)
    if name == "get_daily_health":
        return await _get_daily_health(db, arguments)
    if name == "update_activity":
        return await _update_activity(db, arguments)
    if name == "create_coaching_proposal":
        return await _create_coaching_proposal(db, token, arguments)
    if name == "upsert_training_plan":
        return await _upsert_training_plan(db, arguments)
    if name == "push_session_to_garmin":
        return await _push_session_to_garmin(db, arguments)
    if name == "push_week_to_garmin":
        return await _push_week_to_garmin(db, arguments)

    raise LookupError(f"Unknown tool: {name}")


__all__ = [
    "TOOL_CATALOG",
    "WRITE_TOOL_CATALOG",
    "WRITE_TOOL_NAMES",
    "WRITE_DISABLED_MESSAGE",
    "McpScopeError",
    "McpWriteDisabledError",
    "call_tool",
    "list_tools_for_mcp",
]
