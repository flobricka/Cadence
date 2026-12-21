"""Verified Garmin Connect Personal API client (OAS3 1.0.0, pull-based)."""

from __future__ import annotations

import asyncio
import io
import logging
import zipfile
from datetime import UTC, date, datetime, timedelta
from typing import Any
from urllib.parse import urljoin

import httpx

from app.config import Settings
from app.services.garmin.redact import redact_text, safe_error_message

logger = logging.getLogger(__name__)

TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token"
ACTIVITIES_SEARCH = "/activitylist-service/activities/search/activities"
ACTIVITY_DETAIL = "/activity-service/activity/{activity_id}"
ACTIVITY_DOWNLOAD = "/download-service/files/activity/{activity_id}"
MAXMET_DAILY = "/metrics-service/metrics/maxmet/daily/{start}/{end}"
HRV_DAILY = "/hrv-service/hrv/daily/{start}/{end}"
SLEEP_SUMMARIES = "/sleep-service/sleep/dailySleepSummariesByDate"
BODY_BATTERY = "/wellness-service/wellness/bodyBattery/reports/daily"
DAILY_SUMMARIES = "/usersummary-service/v2/dailysummaries"
HR_ZONES = "/biometric-service/heartRateZones/v2"


class GarminApiError(Exception):
    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.retryable = retryable


class GarminAuthError(GarminApiError):
    """Invalid Personal API key or expired bearer."""


def _parse_jwt_exp(token: str) -> datetime | None:
    """Best-effort JWT exp claim without verifying signature (token from Garmin)."""
    try:
        import base64
        import json

        parts = token.split(".")
        if len(parts) < 2:
            return None
        payload = parts[1] + "=" * (-len(parts[1]) % 4)
        data = json.loads(base64.urlsafe_b64decode(payload.encode("ascii")))
        exp = data.get("exp")
        if exp is None:
            return None
        return datetime.fromtimestamp(int(exp), tz=UTC)
    except Exception:  # noqa: BLE001 — best-effort only
        return None


class GarminPersonalClient:
    """httpx-backed pull client with timeouts, 429/5xx backoff, and 401 re-auth."""

    def __init__(
        self,
        settings: Settings,
        *,
        api_key: str,
        access_token: str | None = None,
        access_token_expires_at: datetime | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        on_token_refresh: Any | None = None,
    ) -> None:
        self._settings = settings
        self._api_key = api_key
        self._access_token = access_token
        self._access_token_expires_at = access_token_expires_at
        self._on_token_refresh = on_token_refresh
        self._transport = transport
        self._client: httpx.AsyncClient | None = None

    @property
    def access_token(self) -> str | None:
        return self._access_token

    @property
    def access_token_expires_at(self) -> datetime | None:
        return self._access_token_expires_at

    @property
    def secrets_for_redaction(self) -> list[str]:
        secrets = [self._api_key]
        if self._access_token:
            secrets.append(self._access_token)
        return secrets

    async def __aenter__(self) -> GarminPersonalClient:
        timeout = httpx.Timeout(self._settings.garmin_http_timeout_seconds)
        self._client = httpx.AsyncClient(
            base_url=self._settings.garmin_api_base_url.rstrip("/") + "/",
            timeout=timeout,
            transport=self._transport,
            follow_redirects=True,
        )
        return self

    async def __aexit__(self, *args: object) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    def _require_client(self) -> httpx.AsyncClient:
        if self._client is None:
            raise RuntimeError("GarminPersonalClient must be used as an async context manager")
        return self._client

    async def ensure_access_token(self, *, force: bool = False) -> str:
        buffer = timedelta(minutes=self._settings.garmin_token_refresh_buffer_minutes)
        now = datetime.now(tz=UTC)
        if (
            not force
            and self._access_token
            and self._access_token_expires_at
            and self._access_token_expires_at - buffer > now
        ):
            return self._access_token

        token, expires_at = await self.exchange_token()
        self._access_token = token
        self._access_token_expires_at = expires_at
        if self._on_token_refresh is not None:
            await self._on_token_refresh(token, expires_at)
        return token

    async def exchange_token(self) -> tuple[str, datetime]:
        client = self._require_client()
        url = urljoin(str(client.base_url), TOKEN_PATH.lstrip("/"))
        try:
            response = await client.post(
                url,
                headers={"Authorization": f"ApiKey {self._api_key}", "Accept": "text/plain"},
            )
        except httpx.HTTPError as exc:
            raise GarminApiError(
                safe_error_message(exc, [self._api_key]),
                retryable=True,
            ) from exc

        if response.status_code in {401, 403}:
            raise GarminAuthError(
                "Garmin Personal API key rejected during token exchange",
                status_code=response.status_code,
            )
        if response.status_code >= 400:
            raise GarminApiError(
                f"Token exchange failed with HTTP {response.status_code}",
                status_code=response.status_code,
                retryable=response.status_code == 429 or response.status_code >= 500,
            )

        token = response.text.strip().strip('"')
        if not token:
            # Some gateways wrap JSON
            try:
                body = response.json()
                if isinstance(body, dict):
                    token = str(
                        body.get("access_token")
                        or body.get("accessToken")
                        or body.get("token")
                        or ""
                    ).strip()
            except Exception:  # noqa: BLE001
                token = ""
        if not token:
            raise GarminApiError("Token exchange returned an empty access token")

        expires_at = _parse_jwt_exp(token) or (
            datetime.now(tz=UTC) + timedelta(hours=24)
        )
        logger.info(
            "Garmin access token obtained; expires_at=%s",
            expires_at.isoformat(),
        )
        return token, expires_at

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        accept: str = "application/json",
        binary: bool = False,
        _retried_auth: bool = False,
    ) -> httpx.Response:
        client = self._require_client()
        token = await self.ensure_access_token()
        headers = {
            "Authorization": f"Bearer {token}",
            "Accept": accept,
        }
        url = path if path.startswith("http") else path.lstrip("/")

        max_attempts = self._settings.garmin_http_max_retries + 1
        attempt = 0
        while True:
            attempt += 1
            try:
                response = await client.request(
                    method, url, params=params, headers=headers
                )
            except httpx.HTTPError as exc:
                if attempt >= max_attempts:
                    raise GarminApiError(
                        safe_error_message(exc, self.secrets_for_redaction),
                        retryable=True,
                    ) from exc
                await asyncio.sleep(self._backoff_seconds(attempt, None))
                continue

            if response.status_code == 401 and not _retried_auth:
                await self.ensure_access_token(force=True)
                return await self._request(
                    method,
                    path,
                    params=params,
                    accept=accept,
                    binary=binary,
                    _retried_auth=True,
                )

            if response.status_code == 429 or response.status_code >= 500:
                if attempt >= max_attempts:
                    raise GarminApiError(
                        f"Garmin API {method} {path} failed with HTTP {response.status_code}",
                        status_code=response.status_code,
                        retryable=True,
                    )
                retry_after = response.headers.get("Retry-After")
                await asyncio.sleep(self._backoff_seconds(attempt, retry_after))
                continue

            if response.status_code >= 400:
                detail = redact_text(
                    response.text[:200],
                    self.secrets_for_redaction,
                )
                raise GarminApiError(
                    f"Garmin API {method} {path} failed with HTTP {response.status_code}: {detail}",
                    status_code=response.status_code,
                    retryable=False,
                )

            return response

    @staticmethod
    def _backoff_seconds(attempt: int, retry_after: str | None) -> float:
        if retry_after:
            try:
                return max(0.5, float(retry_after))
            except ValueError:
                pass
        # Exponential backoff with cap: 0.5, 1, 2, 4… ≤ 8s
        return min(8.0, 0.5 * (2 ** (attempt - 1)))

    async def search_activities(
        self,
        *,
        start: int = 0,
        limit: int = 50,
        start_date: date | None = None,
        end_date: date | None = None,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {"start": start, "limit": limit}
        if start_date is not None:
            params["startDate"] = start_date.isoformat()
        if end_date is not None:
            params["endDate"] = end_date.isoformat()
        response = await self._request("GET", ACTIVITIES_SEARCH, params=params)
        data = response.json()
        if isinstance(data, list):
            return [item for item in data if isinstance(item, dict)]
        if isinstance(data, dict):
            for key in ("activities", "data", "results"):
                nested = data.get(key)
                if isinstance(nested, list):
                    return [item for item in nested if isinstance(item, dict)]
        return []

    async def get_activity(self, activity_id: str) -> dict[str, Any]:
        path = ACTIVITY_DETAIL.format(activity_id=activity_id)
        response = await self._request("GET", path)
        data = response.json()
        return data if isinstance(data, dict) else {}

    async def download_fit(self, activity_id: str) -> bytes:
        """Download ZIP-wrapped `.fit` and return raw FIT bytes."""
        path = ACTIVITY_DOWNLOAD.format(activity_id=activity_id)
        response = await self._request(
            "GET",
            path,
            accept="*/*",
            binary=True,
        )
        return extract_fit_bytes(response.content)

    async def get_maxmet(self, start: date, end: date) -> Any:
        path = MAXMET_DAILY.format(start=start.isoformat(), end=end.isoformat())
        return await self._get_json_optional(path)

    async def get_hrv_daily(self, start: date, end: date) -> Any:
        path = HRV_DAILY.format(start=start.isoformat(), end=end.isoformat())
        return await self._get_json_optional(path)

    async def get_sleep_summaries(self, start: date, end: date) -> Any:
        params = {"startDate": start.isoformat(), "endDate": end.isoformat()}
        return await self._get_json_optional(SLEEP_SUMMARIES, params=params)

    async def get_body_battery(self, start: date, end: date) -> Any:
        params = {"startDate": start.isoformat(), "endDate": end.isoformat()}
        return await self._get_json_optional(BODY_BATTERY, params=params)

    async def get_daily_summaries(self, start: date, end: date) -> Any:
        params = {"startDate": start.isoformat(), "endDate": end.isoformat()}
        return await self._get_json_optional(DAILY_SUMMARIES, params=params)

    async def get_hr_zones(self) -> Any:
        return await self._get_json_optional(HR_ZONES)

    async def _get_json_optional(
        self,
        path: str,
        *,
        params: dict[str, Any] | None = None,
    ) -> Any:
        try:
            response = await self._request("GET", path, params=params)
        except GarminApiError as exc:
            if exc.status_code in {404, 204, 400}:
                logger.info(
                    "Garmin optional endpoint unavailable: %s (%s)",
                    path,
                    exc.status_code,
                )
                return None
            raise
        if response.status_code == 204 or not response.content:
            return None
        try:
            return response.json()
        except Exception:  # noqa: BLE001
            return None


# Cap decompressed FIT extraction to mitigate zip bombs (aligned with upload floor).
MAX_FIT_EXTRACT_BYTES = 25 * 1024 * 1024


def extract_fit_bytes(
    payload: bytes,
    *,
    max_bytes: int = MAX_FIT_EXTRACT_BYTES,
) -> bytes:
    """Unwrap a Garmin ZIP archive to the first `.fit` member, or return raw bytes.

    Enforces a strict decompressed size cap per entry and across the archive to
    prevent zip-bomb expansion into memory.
    """
    if len(payload) > max_bytes:
        raise GarminApiError(
            f"FIT payload exceeds maximum size of {max_bytes} bytes",
            status_code=413,
        )

    if payload[:2] != b"PK":
        return payload

    with zipfile.ZipFile(io.BytesIO(payload)) as zf:
        names = [
            name
            for name in zf.namelist()
            if name.lower().endswith(".fit") and not name.endswith("/")
        ]
        if not names:
            # Fall back to first non-directory member
            names = [name for name in zf.namelist() if not name.endswith("/")]
        if not names:
            raise GarminApiError("Downloaded ZIP contained no FIT file")

        total_declared = 0
        for info in zf.infolist():
            if info.is_dir():
                continue
            # ZipInfo.file_size is the uncompressed size declared in the central directory.
            if info.file_size > max_bytes:
                raise GarminApiError(
                    f"ZIP entry {info.filename!r} exceeds maximum decompressed size "
                    f"of {max_bytes} bytes",
                    status_code=413,
                )
            total_declared += info.file_size
            if total_declared > max_bytes:
                raise GarminApiError(
                    f"ZIP archive exceeds maximum decompressed size of {max_bytes} bytes",
                    status_code=413,
                )

        target = names[0]
        # Stream the chosen member and abort if the declared size was a lie.
        chunks: list[bytes] = []
        read_total = 0
        with zf.open(target, "r") as member:
            while True:
                chunk = member.read(64 * 1024)
                if not chunk:
                    break
                read_total += len(chunk)
                if read_total > max_bytes:
                    raise GarminApiError(
                        f"ZIP entry {target!r} exceeds maximum decompressed size "
                        f"of {max_bytes} bytes",
                        status_code=413,
                    )
                chunks.append(chunk)
        return b"".join(chunks)
