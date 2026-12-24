"""Opt-in MCP write tools — gate, auth, validation, and happy paths."""

from __future__ import annotations

import os
from datetime import UTC, date, datetime
from typing import Any

import pytest
from app.config import get_settings
from app.models.activity import Activity
from app.models.ai_proposal import AiProposal
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from app.services.mcp_tools import WRITE_DISABLED_MESSAGE
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload


def _set_mcp(*, enabled: bool, write_enabled: bool) -> None:
    get_settings.cache_clear()
    os.environ["MCP_ENABLED"] = "true" if enabled else "false"
    os.environ["MCP_WRITE_ENABLED"] = "true" if write_enabled else "false"
    get_settings.cache_clear()


@pytest.fixture
def mcp_read_only():
    _set_mcp(enabled=True, write_enabled=False)
    yield
    _set_mcp(enabled=False, write_enabled=False)


@pytest.fixture
def mcp_writes_on():
    _set_mcp(enabled=True, write_enabled=True)
    yield
    _set_mcp(enabled=False, write_enabled=False)


async def _create_token(
    auth_client: AsyncClient,
    *,
    label: str = "writer",
    scopes: list[str] | None = None,
) -> dict[str, Any]:
    body = {
        "label": label,
        "scopes": scopes
        or [
            "read:activities",
            "read:prs",
            "read:plans",
            "read:health",
            "write:activities",
            "write:plans",
            "write:coaching",
        ],
    }
    response = await auth_client.post("/api/v1/mcp/tokens", json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def _rpc(
    client: AsyncClient,
    token: str,
    method: str,
    params: dict[str, Any] | None = None,
    *,
    req_id: int | str = 1,
) -> Any:
    payload: dict[str, Any] = {"jsonrpc": "2.0", "id": req_id, "method": method}
    if params is not None:
        payload["params"] = params
    return await client.post(
        "/mcp",
        json=payload,
        headers={"Authorization": f"Bearer {token}"},
    )


async def _seed_activity(db: AsyncSession) -> Activity:
    activity = Activity(
        sport="running",
        title="Easy jog",
        start_time=datetime(2024, 7, 1, 6, 0, tzinfo=UTC),
        duration_s=1800.0,
        distance_m=5000.0,
        source="csv",
        notes="original notes",
        garmin_activity_id="mcp-write-1",
    )
    db.add(activity)
    await db.commit()
    await db.refresh(activity)
    return activity


async def _seed_plan(db: AsyncSession) -> TrainingPlan:
    plan = TrainingPlan(
        name="Base block",
        description="Aerobic base",
        start_date=date(2026, 1, 5),
        end_date=date(2026, 2, 1),
        status="active",
    )
    plan.sessions = [
        TrainingPlanSession(
            week_number=1,
            day_of_week=2,
            focus="Easy",
            planned_distance_m=8000,
            zones="Z2",
        )
    ]
    db.add(plan)
    await db.commit()
    loaded = (
        await db.execute(
            select(TrainingPlan)
            .options(selectinload(TrainingPlan.sessions))
            .where(TrainingPlan.id == plan.id)
        )
    ).scalar_one()
    return loaded


@pytest.mark.asyncio
async def test_write_tools_hidden_and_rejected_when_disabled(
    mcp_read_only,
    auth_client: AsyncClient,
    client: AsyncClient,
) -> None:
    created = await _create_token(auth_client)
    token = created["token"]

    listed = await _rpc(client, token, "tools/list")
    assert listed.status_code == 200
    names = {t["name"] for t in listed.json()["result"]["tools"]}
    assert "update_activity" not in names
    assert "create_coaching_proposal" not in names
    assert "upsert_training_plan" not in names
    assert "list_activities" in names

    for tool_name in (
        "update_activity",
        "create_coaching_proposal",
        "upsert_training_plan",
    ):
        arguments: dict[str, Any] = (
            {"activity_id": 1} if tool_name == "update_activity" else {}
        )
        denied = await _rpc(
            client,
            token,
            "tools/call",
            {"name": tool_name, "arguments": arguments},
        )
        assert denied.status_code == 200
        body = denied.json()
        assert body["error"]["code"] == -32003
        assert body["error"]["message"] == WRITE_DISABLED_MESSAGE
        assert "traceback" not in denied.text.lower()
        assert "secret" not in denied.text.lower()


@pytest.mark.asyncio
async def test_write_tools_still_require_bearer_auth(
    mcp_writes_on,
    client: AsyncClient,
) -> None:
    missing = await client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": "update_activity", "arguments": {"activity_id": 1}},
        },
    )
    assert missing.status_code == 401

    invalid = await client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/list",
        },
        headers={"Authorization": "Bearer cad_mcp_not-real"},
    )
    assert invalid.status_code == 401


@pytest.mark.asyncio
async def test_write_tools_listed_when_enabled(
    mcp_writes_on,
    auth_client: AsyncClient,
    client: AsyncClient,
) -> None:
    created = await _create_token(auth_client, scopes=["read:activities", "write:activities"])
    listed = await _rpc(client, created["token"], "tools/list")
    names = {t["name"] for t in listed.json()["result"]["tools"]}
    assert {
        "update_activity",
        "create_coaching_proposal",
        "upsert_training_plan",
        "list_activities",
    } <= names


@pytest.mark.asyncio
async def test_update_activity_happy_path_and_errors(
    mcp_writes_on,
    auth_client: AsyncClient,
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    activity = await _seed_activity(db_session)
    created = await _create_token(auth_client, scopes=["write:activities", "read:activities"])
    token = created["token"]

    updated = await _rpc(
        client,
        token,
        "tools/call",
        {
            "name": "update_activity",
            "arguments": {
                "activity_id": activity.id,
                "title": "Tempo effort",
                "notes": "Felt strong",
                "sport": "Trail Running",
            },
        },
    )
    assert updated.status_code == 200
    payload = updated.json()["result"]["structuredContent"]
    assert payload["id"] == activity.id
    assert payload["title"] == "Tempo effort"
    assert payload["sport"] == "trail_running"

    await db_session.refresh(activity)
    assert activity.title == "Tempo effort"
    assert activity.notes == "Felt strong"
    assert activity.sport == "trail_running"

    # Clear notes via null
    cleared = await _rpc(
        client,
        token,
        "tools/call",
        {
            "name": "update_activity",
            "arguments": {"activity_id": activity.id, "notes": None},
        },
    )
    assert cleared.status_code == 200
    await db_session.refresh(activity)
    assert activity.notes is None

    # Readable via existing read tool
    detail = await _rpc(
        client,
        token,
        "tools/call",
        {"name": "get_activity", "arguments": {"activity_id": activity.id}},
    )
    assert detail.json()["result"]["structuredContent"]["title"] == "Tempo effort"

    missing = await _rpc(
        client,
        token,
        "tools/call",
        {"name": "update_activity", "arguments": {"activity_id": 999999, "title": "x"}},
    )
    assert missing.json()["result"]["isError"] is True
    assert "not found" in missing.json()["result"]["content"][0]["text"].lower()

    bad_title = await _rpc(
        client,
        token,
        "tools/call",
        {
            "name": "update_activity",
            "arguments": {"activity_id": activity.id, "title": "x" * 201},
        },
    )
    assert bad_title.json()["error"]["code"] == -32602
    assert "200" in bad_title.json()["error"]["message"]

    empty = await _rpc(
        client,
        token,
        "tools/call",
        {"name": "update_activity", "arguments": {"activity_id": activity.id}},
    )
    assert empty.json()["error"]["code"] == -32602

    # Missing write scope
    reader = await _create_token(
        auth_client, label="reader-only", scopes=["read:activities"]
    )
    scope_denied = await _rpc(
        client,
        reader["token"],
        "tools/call",
        {
            "name": "update_activity",
            "arguments": {"activity_id": activity.id, "title": "Nope"},
        },
    )
    assert scope_denied.json()["error"]["code"] == -32003
    assert "write:activities" in scope_denied.json()["error"]["message"]


@pytest.mark.asyncio
async def test_create_coaching_proposal_pending_and_readable(
    mcp_writes_on,
    auth_client: AsyncClient,
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    plan = await _seed_plan(db_session)
    session_id = plan.sessions[0].id
    created = await _create_token(auth_client, scopes=["write:coaching"])
    token = created["token"]

    response = await _rpc(
        client,
        token,
        "tools/call",
        {
            "name": "create_coaching_proposal",
            "arguments": {
                "title": "Ease Tuesday",
                "summary": "Trim volume",
                "rationale": "Load spike last week",
                "training_plan_id": plan.id,
                "evidence": [
                    {
                        "type": "weekly_volume_delta",
                        "label": "Volume",
                        "value": 0.25,
                        "detail": "+25%",
                    }
                ],
                "proposed_changes": [
                    {
                        "session_id": session_id,
                        "before": {"planned_distance_m": 8000},
                        "after": {"planned_distance_m": 6000},
                    }
                ],
            },
        },
    )
    assert response.status_code == 200, response.text
    payload = response.json()["result"]["structuredContent"]
    assert payload["status"] == "pending"
    assert payload["title"] == "Ease Tuesday"
    assert payload["reason"] == "Load spike last week"
    assert payload["previous_snapshot"] is None
    proposal_id = payload["id"]

    # Must not auto-apply
    await db_session.refresh(plan.sessions[0])
    assert plan.sessions[0].planned_distance_m == 8000

    listed = await auth_client.get("/api/v1/coaching/proposals", params={"status": "pending"})
    assert listed.status_code == 200
    assert listed.json()["total"] >= 1
    assert any(item["id"] == proposal_id for item in listed.json()["items"])

    row = (
        await db_session.execute(select(AiProposal).where(AiProposal.id == proposal_id))
    ).scalar_one()
    assert row.status == "pending"


@pytest.mark.asyncio
async def test_upsert_training_plan_create_replace_and_readable(
    mcp_writes_on,
    auth_client: AsyncClient,
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    created = await _create_token(
        auth_client, scopes=["write:plans", "read:plans"]
    )
    token = created["token"]

    created_plan = await _rpc(
        client,
        token,
        "tools/call",
        {
            "name": "upsert_training_plan",
            "arguments": {
                "name": "HM build",
                "goal": "Half marathon 2027",
                "start_date": "2026-03-02",
                "weeks": [
                    {
                        "week_number": 1,
                        "focus": "Base",
                        "target_km": 40,
                        "target_zones": "Z2",
                        "sessions": [
                            {
                                "day_of_week": 1,
                                "focus": "Easy",
                                "target_km": 8,
                                "target_zones": "Z2",
                            },
                            {
                                "day_of_week": 6,
                                "focus": "Long",
                                "target_km": 16,
                                "target_zones": "Z2",
                            },
                        ],
                    },
                    {
                        "week_number": 2,
                        "focus": "Build",
                        "sessions": [
                            {
                                "day_of_week": 3,
                                "focus": "Tempo",
                                "target_km": 10,
                                "target_zones": "Z3",
                            }
                        ],
                    },
                ],
            },
        },
    )
    assert created_plan.status_code == 200, created_plan.text
    first = created_plan.json()["result"]["structuredContent"]
    assert first["name"] == "HM build"
    assert first["description"] == "Half marathon 2027"
    assert first["status"] == "active"
    assert first["start_date"] == "2026-03-02"
    assert len(first["sessions"]) == 3
    plan_id = first["id"]
    easy = next(s for s in first["sessions"] if s["day_of_week"] == 1)
    assert easy["planned_distance_m"] == 8000.0
    assert easy["zones"] == "Z2"

    # Readable via MCP read + REST
    via_mcp = await _rpc(
        client, token, "tools/call", {"name": "get_training_plan", "arguments": {}}
    )
    assert via_mcp.json()["result"]["structuredContent"]["id"] == plan_id

    via_api = await auth_client.get(f"/api/v1/training-plans/{plan_id}")
    assert via_api.status_code == 200
    assert via_api.json()["name"] == "HM build"

    # Replace active plan in place
    replaced = await _rpc(
        client,
        token,
        "tools/call",
        {
            "name": "upsert_training_plan",
            "arguments": {
                "name": "HM peak",
                "goal": "Sharpen",
                "start_date": "2026-04-06",
                "weeks": [
                    {
                        "week_number": 1,
                        "focus": "Peak",
                        "target_km": 50,
                        "sessions": [
                            {
                                "day_of_week": 2,
                                "focus": "Intervals",
                                "target_km": 12,
                                "target_zones": "Z4",
                            }
                        ],
                    }
                ],
            },
        },
    )
    assert replaced.status_code == 200, replaced.text
    second = replaced.json()["result"]["structuredContent"]
    assert second["id"] == plan_id
    assert second["name"] == "HM peak"
    assert len(second["sessions"]) == 1
    assert second["sessions"][0]["focus"] == "Intervals"

    active_count = (
        await db_session.execute(
            select(TrainingPlan).where(TrainingPlan.status == "active")
        )
    ).scalars().all()
    assert len(active_count) == 1

    # Validation
    bad = await _rpc(
        client,
        token,
        "tools/call",
        {
            "name": "upsert_training_plan",
            "arguments": {"name": "x", "start_date": "not-a-date", "weeks": []},
        },
    )
    assert bad.json()["error"]["code"] == -32602
