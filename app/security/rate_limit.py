"""Lightweight in-memory sliding-window rate limiter for auth endpoints."""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass

from fastapi import Request


@dataclass(frozen=True, slots=True)
class RateLimitExceeded(Exception):
    """Raised when a key exceeds its allowed request rate."""

    retry_after: int
    detail: str = "Too many requests"


class SlidingWindowRateLimiter:
    """Thread-safe sliding-window limiter keyed by arbitrary strings."""

    def __init__(self, *, max_requests: int, window_seconds: float) -> None:
        if max_requests < 1:
            raise ValueError("max_requests must be >= 1")
        if window_seconds <= 0:
            raise ValueError("window_seconds must be > 0")
        self._max_requests = max_requests
        self._window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    @property
    def max_requests(self) -> int:
        return self._max_requests

    @property
    def window_seconds(self) -> float:
        return self._window_seconds

    def configure(self, *, max_requests: int, window_seconds: float) -> None:
        """Update limits (tests / ops). Clears existing counters."""
        if max_requests < 1:
            raise ValueError("max_requests must be >= 1")
        if window_seconds <= 0:
            raise ValueError("window_seconds must be > 0")
        with self._lock:
            self._max_requests = max_requests
            self._window_seconds = window_seconds
            self._hits.clear()

    def reset(self) -> None:
        """Clear all tracked keys (call between tests)."""
        with self._lock:
            self._hits.clear()

    def check(self, key: str, *, now: float | None = None) -> None:
        """Record a hit for ``key`` or raise ``RateLimitExceeded``."""
        ts = time.monotonic() if now is None else now
        with self._lock:
            window = self._hits[key]
            cutoff = ts - self._window_seconds
            while window and window[0] <= cutoff:
                window.popleft()
            if len(window) >= self._max_requests:
                retry_after = max(1, int(self._window_seconds - (ts - window[0])) + 1)
                raise RateLimitExceeded(retry_after=retry_after)
            window.append(ts)


# Production-friendly defaults: 10 attempts / 60s per key.
# Tests reconfigure via configure() / reset() so existing suites do not flake.
login_rate_limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=60.0)
passkey_login_rate_limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=60.0)


def client_ip(request: Request) -> str:
    """Resolve client IP behind a trusted reverse proxy (Caddy).

    Prefer ``X-Real-IP``, then the first hop of ``X-Forwarded-For``, then the
    ASGI client host. Cadence terminates TLS at Caddy and only binds the app to
    loopback, so these proxy headers are set by our edge — not arbitrary clients.
    """
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        candidate = real_ip.split(",", 1)[0].strip()
        if candidate:
            return candidate

    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        candidate = forwarded.split(",", 1)[0].strip()
        if candidate:
            return candidate

    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def enforce_rate_limit(
    limiter: SlidingWindowRateLimiter,
    key: str,
) -> None:
    """Check ``limiter`` and raise FastAPI ``HTTPException`` 429 on exceed."""
    from fastapi import HTTPException, status

    try:
        limiter.check(key)
    except RateLimitExceeded as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=exc.detail,
            headers={"Retry-After": str(exc.retry_after)},
        ) from exc
