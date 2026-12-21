"""Bounded upload helpers — reject oversized payloads before buffering them."""

from __future__ import annotations

from fastapi import HTTPException, UploadFile, status

# Hard cap for CSV / FIT uploads (and ZIP-bomb floors elsewhere).
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
_READ_CHUNK_BYTES = 64 * 1024


async def read_upload_capped(
    file: UploadFile,
    *,
    max_bytes: int | None = None,
) -> bytes:
    """Stream ``file`` in chunks and abort with HTTP 413 if the size cap is exceeded.

    Prefer ``Content-Length`` when present so we can reject before reading, then
    still enforce the cap while streaming in case the header is missing or wrong.
    """
    limit = MAX_UPLOAD_BYTES if max_bytes is None else max_bytes
    content_length = file.headers.get("content-length") if file.headers else None
    if content_length is not None:
        try:
            declared = int(content_length)
        except ValueError:
            declared = -1
        if declared > limit:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Upload exceeds maximum size of {limit} bytes",
            )

    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(_READ_CHUNK_BYTES)
        if not chunk:
            break
        total += len(chunk)
        if total > limit:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"Upload exceeds maximum size of {limit} bytes",
            )
        chunks.append(chunk)
    return b"".join(chunks)

