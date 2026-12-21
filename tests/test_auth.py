"""Auth and session protection tests."""

import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_health_is_public(client: AsyncClient) -> None:
    response = await client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


@pytest.mark.asyncio
async def test_login_logout_me_flow(client: AsyncClient) -> None:
    denied = await client.get("/api/v1/auth/me")
    assert denied.status_code == 401

    bad = await client.post(
        "/api/v1/auth/login",
        json={"username": "florian", "password": "wrong-password"},
    )
    assert bad.status_code == 401

    ok = await client.post(
        "/api/v1/auth/login",
        json={"username": "florian", "password": "correct-horse-battery"},
    )
    assert ok.status_code == 200
    assert ok.json()["username"] == "florian"
    assert "cadence_session" in ok.cookies

    me = await client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["display_name"] == "Florian"

    logout = await client.post("/api/v1/auth/logout")
    assert logout.status_code == 200

    me_again = await client.get("/api/v1/auth/me")
    assert me_again.status_code == 401


@pytest.mark.asyncio
async def test_protected_routes_require_session(client: AsyncClient) -> None:
    for path in (
        "/api/v1/activities",
        "/api/v1/prs",
        "/api/v1/analytics/heatmap?year=2024",
        "/api/v1/dashboard/archive",
        "/api/v1/export/json",
    ):
        response = await client.get(path)
        assert response.status_code == 401, path
