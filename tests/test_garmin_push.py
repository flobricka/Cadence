"""Garmin Workout Push — encryption, connect/MFA/import, push, MCP tools."""

from __future__ import annotations

import json
from datetime import date
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from app.config import get_settings
from app.models.training_plan import TrainingPlan, TrainingPlanSession
from app.security.crypto import decrypt_bytes, encrypt_bytes
from app.services import garmin_push as push_svc
from app.services.garmin_push import StoredPushPayload, session_date_for
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

TOKEN_BUNDLE = json.dumps(
    {
        "di_token": "access-token-value-aaaaaaaa",
        "di_refresh_token": "refresh-token-value-bbbbbbbb",
        "di_client_id": "cid",
    }
)


def _enable_mcp_write() -> None:
    import os

    os.environ["MCP_ENABLED"] = "true"
    os.environ["MCP_WRITE_ENABLED"] = "true"
    get_settings.cache_clear()


def _disable_mcp_write() -> None:
    import os

    os.environ["MCP_ENABLED"] = "false"
    os.environ["MCP_WRITE_ENABLED"] = "false"
    get_settings.cache_clear()


@pytest.fixture
def mcp_write_on():
    _enable_mcp_write()
    yield
    _disable_mcp_write()


def test_fernet_payload_roundtrip() -> None:
    payload = StoredPushPayload(
        kind="tokens",
        tokens_json='{"di_token":"abc","di_refresh_token":"def","di_client_id":"x"}',
        email_hint="runner@example.com",
    )
    cipher = encrypt_bytes(json.dumps(payload.to_dict()).encode())
    raw = json.loads(decrypt_bytes(cipher).decode())
    restored = StoredPushPayload.from_dict(raw)
    assert restored.tokens_json == payload.tokens_json
    assert restored.email_hint == payload.email_hint


def test_session_date_formula() -> None:
    plan = TrainingPlan(
        id=1,
        name="Plan",
        start_date=date(2026, 1, 5),  # Monday
        status="active",
    )
    session = TrainingPlanSession(
        id=1,
        plan_id=1,
        week_number=2,
        day_of_week=3,  # Wednesday
        focus="Tempo",
    )
    # week 2 Wed = start + 7 + 2 = Jan 14
    assert session_date_for(plan, session) == date(2026, 1, 14)


def test_validate_token_bundle_json_and_base64() -> None:
    bundle = {"di_token": "t", "di_refresh_token": "r", "di_client_id": "c"}
    raw = json.dumps(bundle)
    assert "di_token" in push_svc._validate_token_bundle(raw)
    import base64

    b64 = base64.b64encode(raw.encode()).decode()
    assert "di_refresh_token" in push_svc._validate_token_bundle(b64)


@pytest.mark.asyncio
async def test_import_token_and_status(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    bundle = json.dumps(
        {"di_token": "access-xyz", "di_refresh_token": "refresh-xyz", "di_client_id": "cid"}
    )

    with patch.object(push_svc, "_make_client") as make_client:
        client = MagicMock()
        client.login.return_value = (None, None)
        make_client.return_value = client

        response = await auth_client.post(
            "/api/v1/garmin-push/import-token",
            json={"bundle": bundle},
        )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "connected"
    assert body["source"] == "token_bundle"
    assert "access-xyz" not in response.text
    assert "refresh-xyz" not in response.text

    status = await auth_client.get("/api/v1/garmin-push/status")
    assert status.status_code == 200
    assert status.json()["status"] == "connected"
    assert status.json()["source"] == "token_bundle"
    assert "access-xyz" not in status.text

    deleted = await auth_client.delete("/api/v1/garmin-push/connection")
    assert deleted.status_code == 200
    assert deleted.json()["status"] == "disconnected"


@pytest.mark.asyncio
async def test_connect_pending_mfa_and_verify(auth_client: AsyncClient) -> None:
    with patch.object(push_svc, "_make_client") as make_client:
        client = MagicMock()
        client.login.return_value = ("needs_mfa", {"pending": True, "secret": "mfa-state"})
        make_client.return_value = client

        connect = await auth_client.post(
            "/api/v1/garmin-push/connect",
            json={"email": "flo@example.com", "password": "hunter2-secret"},
        )
    assert connect.status_code == 200, connect.text
    data = connect.json()
    assert data["status"] == "pending_mfa"
    assert data["mfa_ticket"]
    assert "hunter2-secret" not in connect.text
    assert "mfa-state" not in connect.text

    with patch.object(push_svc, "_make_client") as make_client:
        client = MagicMock()
        client.resume_login.return_value = (None, None)
        client.client.dumps.return_value = json.dumps(
            {"di_token": "tok", "di_refresh_token": "ref", "di_client_id": "c"}
        )
        make_client.return_value = client

        verified = await auth_client.post(
            "/api/v1/garmin-push/verify-mfa",
            json={"mfa_ticket": data["mfa_ticket"], "mfa_code": "123456"},
        )
    assert verified.status_code == 200, verified.text
    assert verified.json()["status"] == "connected"
    assert "tok" not in verified.text


@pytest.mark.asyncio
async def test_push_session_idempotent_update(
    auth_client: AsyncClient,
    db_session: AsyncSession,
) -> None:
    plan = TrainingPlan(
        name="Block",
        start_date=date(2026, 3, 2),
        status="active",
    )
    db_session.add(plan)
    await db_session.flush()
    session = TrainingPlanSession(
        plan_id=plan.id,
        week_number=1,
        day_of_week=2,
        focus="Intervals",
        notes="Échauf 10 min. 4×4 min. RC 8 min.",
        planned_distance_m=10000.0,
        planned_duration_s=3600.0,
        zones="Z4",
    )
    db_session.add(session)
    await db_session.commit()

    # Store a connected push session
    with patch.object(push_svc, "_make_client") as make_client:
        client = MagicMock()
        client.login.return_value = (None, None)
        make_client.return_value = client
        await auth_client.post(
            "/api/v1/garmin-push/import-token",
            json={"bundle": TOKEN_BUNDLE},
        )

    mock_garmin = MagicMock()
    mock_garmin.upload_workout.return_value = {"workoutId": 99}
    mock_garmin.update_workout.return_value = {"workoutId": 99}
    mock_garmin.schedule_workout.return_value = {}
    mock_garmin.client.dumps.return_value = TOKEN_BUNDLE
    mock_garmin.login.return_value = (None, None)

    with patch.object(push_svc, "_make_client", return_value=mock_garmin):
        first = await auth_client.post(f"/api/v1/plans/sessions/{session.id}/push-garmin")
    assert first.status_code == 200, first.text
    assert first.json()["ok"] is True
    assert first.json()["garmin_workout_id"] == "99"
    mock_garmin.upload_workout.assert_called_once()
    mock_garmin.schedule_workout.assert_called_with("99", "2026-03-03")

    with patch.object(push_svc, "_make_client", return_value=mock_garmin):
        second = await auth_client.post(f"/api/v1/plans/sessions/{session.id}/push-garmin")
    assert second.status_code == 200
    assert second.json()["ok"] is True
    mock_garmin.update_workout.assert_called()

    plans = await auth_client.get("/api/v1/training-plans")
    item = plans.json()["items"][0]["sessions"][0]
    assert item["garmin_workout_id"] == "99"
    assert item["garmin_scheduled_date"] == "2026-03-03"
    assert item["garmin_pushed_at"]
    assert item["garmin_push_error"] is None


@pytest.mark.asyncio
async def test_push_week_and_error_handling(
    auth_client: AsyncClient, db_session: AsyncSession
) -> None:
    plan = TrainingPlan(name="W", start_date=date(2026, 4, 6), status="active")
    db_session.add(plan)
    await db_session.flush()
    s1 = TrainingPlanSession(
        plan_id=plan.id,
        week_number=1,
        day_of_week=1,
        focus="Easy",
        planned_distance_m=8000.0,
        planned_duration_s=2400.0,
    )
    s2 = TrainingPlanSession(
        plan_id=plan.id,
        week_number=1,
        day_of_week=3,
        focus="Tempo",
        planned_distance_m=10000.0,
        planned_duration_s=3000.0,
    )
    db_session.add_all([s1, s2])
    await db_session.commit()

    with patch.object(push_svc, "_make_client") as make_client:
        client = MagicMock()
        client.login.return_value = (None, None)
        make_client.return_value = client
        await auth_client.post(
            "/api/v1/garmin-push/import-token",
            json={"bundle": TOKEN_BUNDLE},
        )

    mock_garmin = MagicMock()
    mock_garmin.login.return_value = (None, None)
    mock_garmin.client.dumps.return_value = TOKEN_BUNDLE

    def _upload(workout: dict[str, Any]) -> dict[str, Any]:
        if "Tempo" in (workout.get("workoutName") or ""):
            raise RuntimeError("Garmin rate limited")
        return {"workoutId": 11}

    mock_garmin.upload_workout.side_effect = _upload
    mock_garmin.schedule_workout.return_value = {}

    with patch.object(push_svc, "_make_client", return_value=mock_garmin):
        response = await auth_client.post(
            f"/api/v1/plans/{plan.id}/weeks/1/push-garmin"
        )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["pushed"] == 1
    assert body["failed"] == 1
    errors = [r for r in body["results"] if not r["ok"]]
    assert errors and "rate limited" in errors[0]["error"].lower()


@pytest.mark.asyncio
async def test_mcp_push_tools(
    auth_client: AsyncClient, db_session: AsyncSession, mcp_write_on
) -> None:
    plan = TrainingPlan(name="MCP", start_date=date(2026, 5, 4), status="active")
    db_session.add(plan)
    await db_session.flush()
    session = TrainingPlanSession(
        plan_id=plan.id,
        week_number=1,
        day_of_week=1,
        focus="Easy",
        planned_distance_m=5000.0,
        planned_duration_s=1800.0,
    )
    db_session.add(session)
    await db_session.commit()

    created = await auth_client.post(
        "/api/v1/mcp/tokens",
        json={"label": "writer", "scopes": ["write:plans", "read:plans"]},
    )
    assert created.status_code == 201, created.text
    token = created.json()["token"]

    with patch.object(push_svc, "_make_client") as make_client:
        client = MagicMock()
        client.login.return_value = (None, None)
        make_client.return_value = client
        await auth_client.post(
            "/api/v1/garmin-push/import-token",
            json={"bundle": TOKEN_BUNDLE},
        )

    mock_garmin = MagicMock()
    mock_garmin.login.return_value = (None, None)
    mock_garmin.client.dumps.return_value = TOKEN_BUNDLE
    mock_garmin.upload_workout.return_value = {"workoutId": 42}
    mock_garmin.schedule_workout.return_value = {}

    with patch.object(push_svc, "_make_client", return_value=mock_garmin):
        listed = await auth_client.post(
            "/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert listed.status_code == 200
        names = {t["name"] for t in listed.json()["result"]["tools"]}
        assert "push_session_to_garmin" in names
        assert "push_week_to_garmin" in names

        called = await auth_client.post(
            "/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {
                    "name": "push_session_to_garmin",
                    "arguments": {"session_id": session.id},
                },
            },
            headers={"Authorization": f"Bearer {token}"},
        )
    assert called.status_code == 200, called.text
    result = called.json()["result"]
    assert result["isError"] is False
    payload = json.loads(result["content"][0]["text"])
    assert payload["ok"] is True
    assert payload["garmin_workout_id"] == "42"


@pytest.mark.asyncio
async def test_mcp_write_tools_hidden_when_disabled(
    auth_client: AsyncClient, mcp_write_on
) -> None:
    # Disable write while MCP stays on
    import os

    os.environ["MCP_WRITE_ENABLED"] = "false"
    get_settings.cache_clear()

    created = await auth_client.post(
        "/api/v1/mcp/tokens",
        json={"label": "reader", "scopes": ["write:plans", "read:plans"]},
    )
    token = created.json()["token"]
    listed = await auth_client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
        headers={"Authorization": f"Bearer {token}"},
    )
    names = {t["name"] for t in listed.json()["result"]["tools"]}
    assert "push_session_to_garmin" not in names

    _disable_mcp_write()
