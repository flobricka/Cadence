"""Upload size caps and ZIP bomb / oversized FIT extraction tests."""

from __future__ import annotations

import io
import zipfile
from datetime import UTC, datetime
from unittest.mock import AsyncMock, patch

import pytest
from app.security.uploads import MAX_UPLOAD_BYTES, read_upload_capped
from app.services.garmin.client import GarminApiError, extract_fit_bytes
from fastapi import HTTPException, UploadFile
from httpx import AsyncClient
from starlette.datastructures import Headers

from tests.fit_builder import build_fit


class _FakeUpload(UploadFile):
    """Minimal UploadFile stand-in with controllable chunked reads."""

    def __init__(self, data: bytes, *, headers: dict[str, str] | None = None) -> None:
        super().__init__(
            file=io.BytesIO(data),
            filename="payload.bin",
            headers=Headers(headers or {}),
        )


@pytest.mark.asyncio
async def test_read_upload_capped_rejects_oversized_stream() -> None:
    payload = b"x" * 50
    upload = _FakeUpload(payload)
    with pytest.raises(HTTPException) as exc_info:
        await read_upload_capped(upload, max_bytes=32)
    assert exc_info.value.status_code == 413


@pytest.mark.asyncio
async def test_read_upload_capped_rejects_declared_content_length() -> None:
    upload = _FakeUpload(b"tiny", headers={"content-length": "999999"})
    with pytest.raises(HTTPException) as exc_info:
        await read_upload_capped(upload, max_bytes=100)
    assert exc_info.value.status_code == 413


@pytest.mark.asyncio
async def test_read_upload_capped_accepts_under_limit() -> None:
    upload = _FakeUpload(b"hello-fit")
    assert await read_upload_capped(upload, max_bytes=64) == b"hello-fit"


@pytest.mark.asyncio
async def test_import_csv_rejects_oversized_upload(auth_client: AsyncClient) -> None:
    async def _reject(*_args, **_kwargs):  # type: ignore[no-untyped-def]
        from fastapi import HTTPException, status

        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Upload exceeds maximum size of {MAX_UPLOAD_BYTES} bytes",
        )

    with patch("app.api.v1.imports.read_upload_capped", new=_reject):
        response = await auth_client.post(
            "/api/v1/imports/csv",
            files={"file": ("big.csv", b"a,b\n1,2\n", "text/csv")},
        )
    assert response.status_code == 413
    assert "maximum size" in response.json()["detail"].lower()


@pytest.mark.asyncio
async def test_import_fit_rejects_oversized_upload(auth_client: AsyncClient) -> None:
    blob = build_fit(
        start=datetime(2024, 6, 1, 7, 30, tzinfo=UTC),
        distance_m=5000.0,
        duration_s=1400.0,
        activity_id=9001,
    )

    async def _capped(file, *, max_bytes=None):  # type: ignore[no-untyped-def]
        return await read_upload_capped(file, max_bytes=64)

    with patch("app.api.v1.imports.read_upload_capped", new=_capped):
        response = await auth_client.post(
            "/api/v1/imports/fit",
            files={"file": ("run.fit", blob + (b"\x00" * 200), "application/octet-stream")},
        )
    assert response.status_code == 413


def test_extract_fit_bytes_rejects_oversized_raw_payload() -> None:
    with pytest.raises(GarminApiError) as exc_info:
        extract_fit_bytes(b"\x00" * 100, max_bytes=50)
    assert exc_info.value.status_code == 413


def test_extract_fit_bytes_rejects_large_zip_member() -> None:
    # Highly compressible payload: ZIP stays small; declared uncompressed size is large.
    payload = b"x" * 10_000
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("activity.fit", payload)
    zipped = buf.getvalue()
    assert len(zipped) < 2_000  # compressed archive under the test cap
    with pytest.raises(GarminApiError) as exc_info:
        extract_fit_bytes(zipped, max_bytes=2_000)
    assert exc_info.value.status_code == 413
    assert "decompressed" in str(exc_info.value).lower()


def test_extract_fit_bytes_rejects_total_archive_over_cap() -> None:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("a.fit", b"a" * 1_500)
        zf.writestr("b.bin", b"b" * 1_500)
    zipped = buf.getvalue()
    assert len(zipped) < 1_000
    with pytest.raises(GarminApiError) as exc_info:
        extract_fit_bytes(zipped, max_bytes=2_000)
    assert exc_info.value.status_code == 413
    assert "archive" in str(exc_info.value).lower()


def test_extract_fit_bytes_still_unwraps_valid_zip() -> None:
    fit = build_fit(
        start=datetime(2024, 6, 1, 7, 30, tzinfo=UTC),
        distance_m=5000.0,
        duration_s=1400.0,
        activity_id=42,
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("activity.fit", fit)
    assert extract_fit_bytes(buf.getvalue()) == fit
    assert extract_fit_bytes(fit) == fit


@pytest.mark.asyncio
async def test_import_endpoint_streams_via_read_upload_capped(
    auth_client: AsyncClient,
) -> None:
    """Sanity: happy-path CSV still works through the capped reader."""
    csv = (
        "Activity Type,Date,Title,Distance,Calories,Time,Avg HR,Max HR,"
        "Avg Pace,Total Ascent,Activity ID\n"
        "Running,2024-08-01 07:00:00,Easy,5.00,300,0:25:00,140,160,"
        "5:00,10,7777\n"
    )
    spy = AsyncMock(wraps=read_upload_capped)
    with patch("app.api.v1.imports.read_upload_capped", new=spy):
        response = await auth_client.post(
            "/api/v1/imports/csv",
            files={"file": ("activities.csv", csv.encode(), "text/csv")},
        )
    assert response.status_code == 200, response.text
    assert spy.await_count == 1
    assert response.json()["created"] == 1
