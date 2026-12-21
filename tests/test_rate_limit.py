"""Auth login and passkey login rate-limiting tests."""

from __future__ import annotations

from unittest.mock import patch

import pytest
from app.security.rate_limit import (
    SlidingWindowRateLimiter,
    client_ip,
    login_rate_limiter,
    passkey_login_rate_limiter,
)
from httpx import AsyncClient
from starlette.requests import Request


def _request_with_headers(headers: dict[str, str], host: str = "10.0.0.5") -> Request:
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": "/",
        "raw_path": b"/",
        "query_string": b"",
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        "client": (host, 12345),
        "server": ("test", 80),
    }
    return Request(scope)


def test_client_ip_prefers_real_ip_then_forwarded_for() -> None:
    assert client_ip(_request_with_headers({"X-Real-IP": "203.0.113.9"})) == "203.0.113.9"
    assert (
        client_ip(_request_with_headers({"X-Forwarded-For": "198.51.100.7, 10.0.0.1"}))
        == "198.51.100.7"
    )
    assert client_ip(_request_with_headers({})) == "10.0.0.5"


def test_sliding_window_raises_with_retry_after() -> None:
    from app.security.rate_limit import RateLimitExceeded

    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=30.0)
    limiter.check("k", now=100.0)
    limiter.check("k", now=100.5)
    with pytest.raises(RateLimitExceeded) as exc_info:
        limiter.check("k", now=101.0)
    assert exc_info.value.retry_after >= 1


@pytest.mark.asyncio
async def test_login_rate_limit_returns_429_with_retry_after(client: AsyncClient) -> None:
    login_rate_limiter.configure(max_requests=3, window_seconds=60.0)
    for _ in range(3):
        response = await client.post(
            "/api/v1/auth/login",
            json={"username": "florian", "password": "wrong-password"},
        )
        assert response.status_code == 401

    blocked = await client.post(
        "/api/v1/auth/login",
        json={"username": "florian", "password": "wrong-password"},
    )
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers
    assert int(blocked.headers["Retry-After"]) >= 1
    assert "too many" in blocked.json()["detail"].lower()


@pytest.mark.asyncio
async def test_passkey_login_options_rate_limit_returns_429(client: AsyncClient) -> None:
    passkey_login_rate_limiter.configure(max_requests=2, window_seconds=60.0)

    for _ in range(2):
        ok = await client.post("/api/v1/auth/passkeys/login/options")
        assert ok.status_code == 200

    blocked = await client.post("/api/v1/auth/passkeys/login/options")
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers
    assert int(blocked.headers["Retry-After"]) >= 1


@pytest.mark.asyncio
async def test_passkey_login_verify_rate_limit_returns_429(client: AsyncClient) -> None:
    from app.services.webauthn import WebAuthnError

    passkey_login_rate_limiter.configure(max_requests=2, window_seconds=60.0)
    credential = {
        "id": "x",
        "rawId": "x",
        "type": "public-key",
        "response": {
            "clientDataJSON": "e30",
            "authenticatorData": "e30",
            "signature": "e30",
            "userHandle": None,
        },
        "clientExtensionResults": {},
    }

    call_count = {"n": 0}

    async def _fake_complete(*_args, **_kwargs):  # type: ignore[no-untyped-def]
        call_count["n"] += 1
        raise WebAuthnError("invalid", status_code=400)

    with patch(
        "app.services.webauthn.complete_authentication",
        new=_fake_complete,
    ):
        for _ in range(2):
            response = await client.post(
                "/api/v1/auth/passkeys/login/verify",
                json={"credential": credential},
            )
            assert response.status_code == 400

        blocked = await client.post(
            "/api/v1/auth/passkeys/login/verify",
            json={"credential": credential},
        )
        assert blocked.status_code == 429
        assert "Retry-After" in blocked.headers
        # Third attempt blocked before the service runs.
        assert call_count["n"] == 2
