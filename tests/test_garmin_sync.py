"""Garmin Personal API client, sync, redaction, and endpoint tests (mocked httpx)."""

from __future__ import annotations

import io
import zipfile
from datetime import UTC, date, datetime, timedelta

import httpx
import pytest
from app.config import get_settings
from app.models.activity import Activity
from app.models.daily_health import DailyHealth
from app.models.sync_run import SyncRun
from app.services.csv_import import import_garmin_csv
from app.services.garmin.client import (
    GarminAuthError,
    GarminPersonalClient,
    extract_fit_bytes,
)
from app.services.garmin.credentials import (
    GarminCredentialPayload,
    get_garmin_payload,
    store_garmin_credentials,
)
from app.services.garmin.redact import assert_no_plaintext, redact_text
from app.services.garmin.sync import run_garmin_sync
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from tests.fit_builder import build_fit

API_KEY = "test-garmin-personal-api-key-NEVER-LEAK"
BEARER = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJzdWIiOiIxIiwiZXhwIjo0MTAyNDQ0ODAwfQ."
    "signature"
)


def _zip_fit(fit_bytes: bytes) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("activity.fit", fit_bytes)
    return buf.getvalue()


class MockTransport(httpx.MockTransport):
    """Configurable Garmin Personal API mock."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []
        self.token_calls = 0
        self.fail_token_once = False
        self.activities: list[dict] = []
        self.fit_by_id: dict[str, bytes] = {}
        self.force_401_once = False
        self._did_401 = False
        self.rate_limit_once = False
        self._did_429 = False
        self.server_error_once = False
        self._did_500 = False
        self.reject_key = False
        self.daily_summaries: dict = {"data": []}
        self.hrv: list = []
        self.sleep: list = []
        self.body_battery: list = []
        self.maxmet: list = []
        self.hr_zones: list = [{"sport": "RUNNING", "zone1Floor": 100}]
        super().__init__(self._handler)

    def _handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        method = request.method
        self.calls.append((method, path))

        if path.endswith("/personal-api/personal-api-key/token"):
            self.token_calls += 1
            auth = request.headers.get("Authorization", "")
            if self.reject_key or not auth.startswith("ApiKey "):
                return httpx.Response(401, text="unauthorized")
            if self.fail_token_once and self.token_calls == 1:
                return httpx.Response(500, text="boom")
            # Return raw JWT string (Garmin Personal API behaviour)
            return httpx.Response(200, text=BEARER)

        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return httpx.Response(401, text="missing bearer")

        if self.force_401_once and not self._did_401:
            self._did_401 = True
            return httpx.Response(401, text="expired")

        if self.rate_limit_once and not self._did_429:
            self._did_429 = True
            return httpx.Response(429, headers={"Retry-After": "0"}, text="slow down")

        if self.server_error_once and not self._did_500:
            self._did_500 = True
            return httpx.Response(500, text="upstream")

        if "/activities/search/activities" in path:
            return httpx.Response(200, json=self.activities)

        if "/download-service/files/activity/" in path:
            aid = path.rstrip("/").split("/")[-1]
            blob = self.fit_by_id.get(aid)
            if blob is None:
                return httpx.Response(404, text="missing")
            return httpx.Response(
                200,
                content=blob,
                headers={"Content-Type": "application/zip"},
            )

        if "/activity-service/activity/" in path and "/workouts" not in path:
            aid = path.rstrip("/").split("/")[-1]
            return httpx.Response(
                200,
                json={
                    "activityId": aid,
                    "activityName": f"Run {aid}",
                    "summaryDTO": {
                        "activityName": f"Run {aid}",
                        "activityType": {"typeKey": "running"},
                    },
                },
            )

        if "/usersummary-service/v2/dailysummaries" in path:
            return httpx.Response(200, json=self.daily_summaries)

        if "/hrv-service/hrv/daily/" in path:
            return httpx.Response(200, json=self.hrv)

        if "/sleep-service/sleep/dailySleepSummariesByDate" in path:
            return httpx.Response(200, json=self.sleep)

        if "/wellness-service/wellness/bodyBattery/reports/daily" in path:
            return httpx.Response(200, json=self.body_battery)

        if "/metrics-service/metrics/maxmet/daily/" in path:
            return httpx.Response(200, json=self.maxmet)

        if "/biometric-service/heartRateZones/v2" in path:
            return httpx.Response(200, json=self.hr_zones)

        return httpx.Response(404, text=f"unhandled {path}")


@pytest.fixture
def transport() -> MockTransport:
    return MockTransport()


@pytest.mark.asyncio
async def test_token_exchange_and_24h_cache(transport: MockTransport) -> None:
    settings = get_settings()
    async with GarminPersonalClient(
        settings, api_key=API_KEY, transport=transport
    ) as client:
        token1 = await client.ensure_access_token()
        assert token1 == BEARER
        assert client.access_token_expires_at is not None
        # Second call should reuse cached token (no second exchange)
        token2 = await client.ensure_access_token()
        assert token2 == BEARER
        assert transport.token_calls == 1


@pytest.mark.asyncio
async def test_token_refresh_on_401(transport: MockTransport) -> None:
    settings = get_settings()
    transport.force_401_once = True
    transport.activities = []
    async with GarminPersonalClient(
        settings, api_key=API_KEY, transport=transport
    ) as client:
        await client.ensure_access_token()
        page = await client.search_activities()
        assert page == []
        # Initial exchange + forced re-auth exchange
        assert transport.token_calls == 2


@pytest.mark.asyncio
async def test_backoff_on_429_and_5xx(transport: MockTransport) -> None:
    settings = get_settings()
    transport.rate_limit_once = True
    transport.server_error_once = True
    transport.activities = [{"activityId": 1}]
    async with GarminPersonalClient(
        settings, api_key=API_KEY, transport=transport
    ) as client:
        page = await client.search_activities()
        assert len(page) == 1


@pytest.mark.asyncio
async def test_reject_bad_api_key(transport: MockTransport) -> None:
    settings = get_settings()
    transport.reject_key = True
    async with GarminPersonalClient(
        settings, api_key="bad-key", transport=transport
    ) as client:
        with pytest.raises(GarminAuthError):
            await client.exchange_token()


def test_extract_fit_from_zip() -> None:
    raw = b".FIT-raw-not-really"
    zipped = _zip_fit(raw)
    assert extract_fit_bytes(zipped) == raw
    assert extract_fit_bytes(raw) == raw


@pytest.mark.asyncio
async def test_fit_download_upgrades_csv_without_duplicate(
    db_session: AsyncSession,
    transport: MockTransport,
) -> None:
    csv = (
        "Activity Type,Date,Title,Distance,Calories,Time,Avg HR,Max HR,"
        "Avg Pace,Best Pace,Total Ascent,Total Descent,Avg Run Cadence,"
        "Max Run Cadence,Moving Time,Activity ID\n"
        "Running,2024-06-01 07:30:00,Morning 5K,5.02,320,0:24:10,148,172,"
        "4:48,4:12,42,--,164,178,0:23:55,9001\n"
    )
    await import_garmin_csv(db_session, csv)
    await db_session.commit()

    start = datetime(2024, 6, 1, 7, 30, tzinfo=UTC)
    fit = build_fit(start=start, distance_m=5020, duration_s=1450)
    transport.activities = [
        {
            "activityId": 9001,
            "activityName": "Morning 5K",
            "startTimeGMT": "2024-06-01 07:30:00",
            "distance": 5020,
        }
    ]
    transport.fit_by_id["9001"] = _zip_fit(fit)
    transport.daily_summaries = {"data": []}

    await store_garmin_credentials(
        db_session,
        GarminCredentialPayload(api_key=API_KEY, key_set_at=datetime.now(tz=UTC)),
    )
    await db_session.commit()

    outcome = await run_garmin_sync(
        db_session,
        settings=get_settings(),
        days=30,
        transport=transport,
        force=True,
    )
    await db_session.commit()

    assert outcome.run.status == "succeeded"
    assert outcome.run.activities_fetched == 1
    assert outcome.run.activities_upgraded == 1
    assert outcome.run.activities_created == 0

    count = (
        await db_session.execute(
            select(func.count()).select_from(Activity).where(
                Activity.garmin_activity_id == "9001"
            )
        )
    ).scalar_one()
    assert count == 1

    activity = (
        await db_session.execute(
            select(Activity).where(Activity.garmin_activity_id == "9001")
        )
    ).scalar_one()
    assert activity.source == "fit"
    assert activity.has_streams is True


@pytest.mark.asyncio
async def test_daily_health_upsert(
    db_session: AsyncSession,
    transport: MockTransport,
) -> None:
    day = date.today().isoformat()
    transport.activities = []
    transport.daily_summaries = {
        "data": [
            {
                "calendarDate": day,
                "restingHeartRate": 48,
                "totalSteps": 9000,
                "averageStressLevel": 22,
                "bodyBatteryMostRecentValue": 71,
            }
        ]
    }
    transport.hrv = [
        {
            "calendarDate": day,
            "hrvSummary": {"lastNightAvg": 62},
        }
    ]
    transport.sleep = [
        {
            "calendarDate": day,
            "dailySleepDTO": {"sleepTimeSeconds": 25000, "calendarDate": day},
        }
    ]
    transport.body_battery = [
        {"calendarDate": day, "bodyBatteryMostRecentValue": 74}
    ]
    transport.maxmet = [
        {"calendarDate": day, "vo2MaxPreciseValue": 52.3}
    ]

    await store_garmin_credentials(
        db_session,
        GarminCredentialPayload(api_key=API_KEY, key_set_at=datetime.now(tz=UTC)),
    )
    outcome = await run_garmin_sync(
        db_session, settings=get_settings(), days=3, transport=transport, force=True
    )
    await db_session.commit()
    assert outcome.run.status == "succeeded"
    assert outcome.run.health_days_synced >= 1

    row = (
        await db_session.execute(select(DailyHealth).where(DailyHealth.day == date.today()))
    ).scalar_one()
    assert row.resting_hr == 48
    assert row.hrv == 62
    assert row.sleep_seconds == 25000
    assert row.body_battery == 74
    assert row.vo2max == 52.3
    assert row.steps == 9000


@pytest.mark.asyncio
async def test_single_flight_lock(
    db_session: AsyncSession,
    transport: MockTransport,
) -> None:
    await store_garmin_credentials(
        db_session,
        GarminCredentialPayload(api_key=API_KEY, key_set_at=datetime.now(tz=UTC)),
    )
    # Seed a running sync
    running = SyncRun(
        provider="garmin",
        status="running",
        started_at=datetime.now(tz=UTC),
        lookback_days=7,
    )
    db_session.add(running)
    await db_session.flush()

    outcome = await run_garmin_sync(
        db_session, settings=get_settings(), days=7, transport=transport, force=False
    )
    assert outcome.run.status == "skipped"
    assert outcome.acquired_lock is False


@pytest.mark.asyncio
async def test_credentials_encrypted_at_rest(db_session: AsyncSession) -> None:
    await store_garmin_credentials(
        db_session,
        GarminCredentialPayload(api_key=API_KEY, key_set_at=datetime.now(tz=UTC)),
    )
    await db_session.commit()
    from app.models.integration_credential import IntegrationCredential

    row = (
        await db_session.execute(select(IntegrationCredential))
    ).scalar_one()
    assert API_KEY.encode() not in row.ciphertext
    loaded = await get_garmin_payload(db_session)
    assert loaded is not None
    assert loaded.api_key == API_KEY


def test_redaction_helpers() -> None:
    text = f"Authorization: ApiKey {API_KEY} token={BEARER}"
    redacted = redact_text(text, [API_KEY, BEARER])
    assert API_KEY not in redacted
    assert BEARER not in redacted
    assert_no_plaintext({"ok": True}, [API_KEY])
    with pytest.raises(AssertionError):
        assert_no_plaintext({"key": API_KEY}, [API_KEY])


@pytest.mark.asyncio
async def test_api_store_status_sync_disconnect(
    auth_client,
    db_session: AsyncSession,
    transport: MockTransport,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Patch client used by API to use mock transport via run_garmin_sync / store key
    # For key validation, patch GarminPersonalClient to inject transport.
    from app.api.v1 import garmin as garmin_api
    from app.services.garmin import client as client_mod

    original = client_mod.GarminPersonalClient

    class Patched(original):  # type: ignore[valid-type,misc]
        def __init__(self, *args, **kwargs):  # type: ignore[no-untyped-def]
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(client_mod, "GarminPersonalClient", Patched)
    monkeypatch.setattr(garmin_api, "GarminPersonalClient", Patched)

    # Also patch sync module client
    from app.services.garmin import sync as sync_mod

    monkeypatch.setattr(sync_mod, "GarminPersonalClient", Patched)

    transport.activities = []
    day = date.today().isoformat()
    transport.daily_summaries = {
        "data": [{"calendarDate": day, "restingHeartRate": 50, "totalSteps": 100}]
    }

    # Store key
    response = await auth_client.post(
        "/api/v1/integrations/garmin/key",
        json={
            "api_key": API_KEY,
            "key_expires_at": (datetime.now(tz=UTC) + timedelta(days=90)).isoformat(),
            "validate_token": True,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["connection"] == "connected"
    assert API_KEY not in response.text
    assert BEARER not in response.text

    status = await auth_client.get("/api/v1/integrations/garmin/status")
    assert status.status_code == 200
    status_body = status.json()
    assert status_body["connection"] == "connected"
    assert status_body["token_cached"] is True
    assert API_KEY not in status.text

    sync = await auth_client.post(
        "/api/v1/integrations/garmin/sync",
        json={"days": 3},
    )
    assert sync.status_code == 200, sync.text
    sync_body = sync.json()
    assert sync_body["run"]["status"] == "succeeded"
    assert API_KEY not in sync.text

    deleted = await auth_client.delete("/api/v1/integrations/garmin/key")
    assert deleted.status_code == 200
    after = await auth_client.get("/api/v1/integrations/garmin/status")
    assert after.json()["connection"] == "disconnected"


@pytest.mark.asyncio
async def test_api_rejects_invalid_key(
    auth_client,
    transport: MockTransport,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.api.v1 import garmin as garmin_api
    from app.services.garmin import client as client_mod

    transport.reject_key = True

    class Patched(client_mod.GarminPersonalClient):  # type: ignore[misc]
        def __init__(self, *args, **kwargs):  # type: ignore[no-untyped-def]
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(garmin_api, "GarminPersonalClient", Patched)

    response = await auth_client.post(
        "/api/v1/integrations/garmin/key",
        json={"api_key": "definitely-wrong-key", "validate_token": True},
    )
    assert response.status_code == 400
    assert "rejected" in response.json()["detail"].lower()


@pytest.mark.asyncio
async def test_unauthenticated_garmin_routes(client) -> None:
    assert (await client.get("/api/v1/integrations/garmin/status")).status_code == 401
    assert (
        await client.post(
            "/api/v1/integrations/garmin/key",
            json={"api_key": "x" * 20},
        )
    ).status_code == 401
    assert (await client.post("/api/v1/integrations/garmin/sync")).status_code == 401
