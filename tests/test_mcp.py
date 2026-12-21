"""Read-only MCP auth surface, token management, and tool catalog tests."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from app.config import get_settings
from app.models.activity import Activity, ActivityStream
from app.models.daily_health import DailyHealth
from app.models.mcp_token import McpToken
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from app.services.mcp_tokens import hash_token
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


def _enable_mcp() -> None:
    get_settings.cache_clear()
    import os

    os.environ["MCP_ENABLED"] = "true"
    get_settings.cache_clear()


def _disable_mcp() -> None:
    get_settings.cache_clear()
    import os

    os.environ["MCP_ENABLED"] = "false"
    get_settings.cache_clear()


@pytest.fixture
def mcp_on():
    _enable_mcp()
    yield
    _disable_mcp()


async def _create_token(
    auth_client: AsyncClient,
    *,
    label: str = "test-client",
    scopes: list[str] | None = None,
    expires_at: str | None = None,
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "label": label,
        "scopes": scopes
        or ["read:activities", "read:prs", "read:plans", "read:health"],
    }
    if expires_at is not None:
        body["expires_at"] = expires_at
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
    response = await client.post(
        "/mcp",
        json=payload,
        headers={"Authorization": f"Bearer {token}"},
    )
    return response


@pytest.mark.asyncio
async def test_mcp_disabled_returns_404(client: AsyncClient, auth_client: AsyncClient) -> None:
    _disable_mcp()
    created = await _create_token(auth_client)
    response = await client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        headers={"Authorization": f"Bearer {created['token']}"},
    )
    assert response.status_code == 404
    assert "disabled" in response.json()["detail"].lower()


@pytest.mark.asyncio
async def test_token_management_requires_session(client: AsyncClient) -> None:
    listed = await client.get("/api/v1/mcp/tokens")
    assert listed.status_code == 401

    created = await client.post(
        "/api/v1/mcp/tokens",
        json={"label": "x", "scopes": ["read:activities"]},
    )
    assert created.status_code == 401

    revoked = await client.delete("/api/v1/mcp/tokens/1")
    assert revoked.status_code == 401


@pytest.mark.asyncio
async def test_create_list_revoke_never_stores_plaintext(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    created = await _create_token(
        auth_client,
        label="Claude",
        scopes=["read:activities", "read:prs"],
    )
    plaintext = created["token"]
    assert plaintext.startswith("cad_mcp_")
    assert created["token_prefix"] == plaintext[:12]
    assert "token_hash" not in created

    listed = await auth_client.get("/api/v1/mcp/tokens")
    assert listed.status_code == 200
    items = listed.json()["items"]
    assert len(items) == 1
    assert "token" not in items[0]
    assert "token_hash" not in items[0]
    assert items[0]["token_prefix"] == plaintext[:12]
    assert set(items[0]["scopes"]) == {"read:activities", "read:prs"}

    row = (
        await db_session.execute(select(McpToken).where(McpToken.id == created["id"]))
    ).scalar_one()
    assert row.token_hash == hash_token(plaintext)
    assert plaintext not in row.token_hash
    assert row.token_prefix == plaintext[:12]

    revoked = await auth_client.delete(f"/api/v1/mcp/tokens/{created['id']}")
    assert revoked.status_code == 200
    assert revoked.json()["revoked_at"] is not None

    listed_after = await auth_client.get("/api/v1/mcp/tokens")
    assert listed_after.json()["items"][0]["revoked_at"] is not None


@pytest.mark.asyncio
async def test_bearer_auth_failures(mcp_on, auth_client: AsyncClient, client: AsyncClient) -> None:
    missing = await client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"})
    assert missing.status_code == 401

    invalid = await client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        headers={"Authorization": "Bearer cad_mcp_not-a-real-token"},
    )
    assert invalid.status_code == 401

    created = await _create_token(auth_client, scopes=["read:activities"])
    await auth_client.delete(f"/api/v1/mcp/tokens/{created['id']}")
    revoked = await client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        headers={"Authorization": f"Bearer {created['token']}"},
    )
    assert revoked.status_code == 401
    assert "revoked" in revoked.json()["detail"].lower()

    expired = await _create_token(
        auth_client,
        label="expired",
        scopes=["read:activities"],
        expires_at=(datetime.now(UTC) - timedelta(days=1)).isoformat(),
    )
    expired_resp = await client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        headers={"Authorization": f"Bearer {expired['token']}"},
    )
    assert expired_resp.status_code == 401
    assert "expired" in expired_resp.json()["detail"].lower()


@pytest.mark.asyncio
async def test_tools_list_is_read_only_and_missing_scope_rejects(
    mcp_on,
    auth_client: AsyncClient,
    client: AsyncClient,
) -> None:
    created = await _create_token(auth_client, scopes=["read:activities"])
    token = created["token"]

    listed = await _rpc(client, token, "tools/list")
    assert listed.status_code == 200
    tools = listed.json()["result"]["tools"]
    names = {t["name"] for t in tools}
    assert names == {
        "list_activities",
        "get_activity",
        "get_prs",
        "get_heatmap",
        "get_training_plan",
        "get_daily_health",
    }
    forbidden = {"create", "update", "delete", "write", "import", "sync", "accept", "reject"}
    joined = " ".join(names).lower()
    assert not any(word in joined for word in forbidden)

    denied = await _rpc(
        client,
        token,
        "tools/call",
        {"name": "get_prs", "arguments": {}},
    )
    assert denied.status_code == 200
    body = denied.json()
    assert body["error"]["code"] == -32003
    assert "read:prs" in body["error"]["message"]


@pytest.mark.asyncio
async def test_all_six_readonly_tools(
    mcp_on,
    auth_client: AsyncClient,
    client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    activity = Activity(
        sport="running",
        title="Morning 5K",
        start_time=datetime(2024, 6, 1, 7, 30, tzinfo=UTC),
        duration_s=1450.0,
        distance_m=5020.0,
        elevation_gain_m=42.0,
        avg_hr=148.0,
        max_hr=172.0,
        avg_pace_s_per_km=288.0,
        source="csv",
        has_streams=True,
        garmin_activity_id="mcp-1001",
    )
    db_session.add(activity)
    await db_session.flush()
    db_session.add(
        ActivityStream(
            activity_id=activity.id,
            splits=[{"distance_m": 1000, "duration_s": 290, "pace_s_per_km": 290}],
            series={"hr": [140, 145], "lat": [45.5, 45.51], "lon": [-73.5, -73.49]},
            sample_count=2,
        )
    )
    plan = TrainingPlan(
        name="Rebuild",
        description="Five-week rebuild",
        start_date=date(2026, 1, 5),
        end_date=date(2026, 2, 8),
        status="active",
    )
    plan.sessions = [
        TrainingPlanSession(
            week_number=1,
            day_of_week=1,
            focus="Easy",
            planned_distance_m=8000,
            zones="Z2",
        )
    ]
    db_session.add(plan)
    db_session.add(
        DailyHealth(
            day=date(2024, 6, 1),
            resting_hr=48.0,
            hrv=72.0,
            sleep_seconds=25000,
            body_battery=81.0,
            vo2max=52.0,
        )
    )
    await db_session.commit()

    created = await _create_token(auth_client)
    token = created["token"]

    init = await _rpc(client, token, "initialize", {"protocolVersion": "2024-11-05"})
    assert init.status_code == 200
    assert init.json()["result"]["serverInfo"]["name"] == "cadence"

    ping = await _rpc(client, token, "ping")
    assert ping.status_code == 200
    assert ping.json()["result"] == {}

    activities = await _rpc(
        client,
        token,
        "tools/call",
        {"name": "list_activities", "arguments": {"sport": "running", "limit": 10}},
    )
    assert activities.status_code == 200
    act_payload = activities.json()["result"]["structuredContent"]
    assert act_payload["total"] >= 1
    assert act_payload["items"][0]["title"] == "Morning 5K"

    detail = await _rpc(
        client,
        token,
        "tools/call",
        {"name": "get_activity", "arguments": {"activity_id": activity.id}},
    )
    assert detail.status_code == 200
    detail_payload = detail.json()["result"]["structuredContent"]
    assert detail_payload["id"] == activity.id
    assert detail_payload["streams_metadata"]["sample_count"] == 2
    assert detail_payload["stream"]["series"] is None

    prs = await _rpc(client, token, "tools/call", {"name": "get_prs", "arguments": {}})
    assert prs.status_code == 200
    pr_payload = prs.json()["result"]["structuredContent"]
    assert "efforts" in pr_payload
    assert "5K" in pr_payload["targets"]

    heatmap = await _rpc(
        client,
        token,
        "tools/call",
        {"name": "get_heatmap", "arguments": {"year": 2024}},
    )
    assert heatmap.status_code == 200
    heat_payload = heatmap.json()["result"]["structuredContent"]
    assert heat_payload["year"] == 2024
    assert heat_payload["total_activities"] >= 1

    plan_resp = await _rpc(
        client,
        token,
        "tools/call",
        {"name": "get_training_plan", "arguments": {}},
    )
    assert plan_resp.status_code == 200
    plan_payload = plan_resp.json()["result"]["structuredContent"]
    assert plan_payload["name"] == "Rebuild"
    assert len(plan_payload["sessions"]) == 1

    health = await _rpc(
        client,
        token,
        "tools/call",
        {
            "name": "get_daily_health",
            "arguments": {"date_from": "2024-06-01", "date_to": "2024-06-01"},
        },
    )
    assert health.status_code == 200
    health_payload = health.json()["result"]["structuredContent"]
    assert health_payload["count"] == 1
    assert health_payload["items"][0]["vo2max"] == 52.0
    assert health_payload["items"][0]["hrv"] == 72.0

    # last_used_at should advance on successful auth
    listed = await auth_client.get("/api/v1/mcp/tokens")
    assert listed.json()["items"][0]["last_used_at"] is not None


@pytest.mark.asyncio
async def test_mcp_does_not_leak_secrets_in_tool_payloads(
    mcp_on,
    auth_client: AsyncClient,
    client: AsyncClient,
) -> None:
    created = await _create_token(auth_client, scopes=["read:activities"])
    response = await _rpc(client, created["token"], "tools/list")
    text = response.text.lower()
    assert "password_hash" not in text
    assert "token_hash" not in text
    assert "fernet" not in text
    assert "api_key" not in text


@pytest.mark.asyncio
async def test_mcp_internal_error_does_not_leak_exception_details(
    mcp_on,
    auth_client: AsyncClient,
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created = await _create_token(auth_client, scopes=["read:activities"])
    secret = "super-secret-db-dsn-should-never-leak"

    def _boom(*_args: Any, **_kwargs: Any) -> Any:
        raise RuntimeError(secret)

    monkeypatch.setattr("app.services.mcp_tools.list_tools_for_mcp", _boom)
    response = await _rpc(client, created["token"], "tools/list")
    assert response.status_code == 200
    body = response.json()
    assert body["error"]["code"] == -32603
    assert body["error"]["message"] == "Internal error"
    assert "data" not in body["error"]
    assert secret not in response.text
