"""MCP tool handlers — read tools always; write tools when MCP_WRITE_ENABLED."""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings, get_settings
from app.models.activity import Activity
from app.models.daily_health import DailyHealth
from app.models.mcp_token import McpToken
from app.models.training_plan import TrainingPlan
from app.schemas.activity import ActivityDetail, ActivityStreamOut, ActivitySummary
from app.schemas.analytics import DaySquareOut, HeatmapOut
from app.schemas.prs import EffortOut, PRReportOut
from app.schemas.training_plan import TrainingPlanOut
from app.services.garmin_push import GarminPushError, push_session_by_id, push_week
from app.services.heatmap import build_heatmap
from app.services.mcp_tokens import McpScopeError, require_scope
from app.services.prs import compute_prs

READ_TOOL_CATALOG: list[dict[str, Any]] = [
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


def _catalog(settings: Settings | None = None) -> list[dict[str, Any]]:
    cfg = settings or get_settings()
    tools = list(READ_TOOL_CATALOG)
    if cfg.mcp_write_enabled:
        tools.extend(WRITE_TOOL_CATALOG)
    return tools


# Back-compat alias used by tests / imports
TOOL_CATALOG = READ_TOOL_CATALOG + WRITE_TOOL_CATALOG


def list_tools_for_mcp(settings: Settings | None = None) -> list[dict[str, Any]]:
    """Public tools/list payload — names, descriptions, schemas only (no scopes)."""
    return [
        {
            "name": tool["name"],
            "description": tool["description"],
            "inputSchema": tool["inputSchema"],
        }
        for tool in _catalog(settings)
    ]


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
    tools_by_name = {tool["name"]: tool for tool in _catalog(cfg)}
    tool = tools_by_name.get(name)
    if tool is None:
        # Distinguish unknown vs write-disabled
        if any(t["name"] == name for t in WRITE_TOOL_CATALOG) and not cfg.mcp_write_enabled:
            raise PermissionError(
                f"Write tool {name} requires MCP_WRITE_ENABLED=true"
            )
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
    if name == "push_session_to_garmin":
        return await _push_session_to_garmin(db, arguments)
    if name == "push_week_to_garmin":
        return await _push_week_to_garmin(db, arguments)

    raise LookupError(f"Unknown tool: {name}")


__all__ = [
    "TOOL_CATALOG",
    "READ_TOOL_CATALOG",
    "WRITE_TOOL_CATALOG",
    "McpScopeError",
    "call_tool",
    "list_tools_for_mcp",
]
