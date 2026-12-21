"""Secret redaction helpers — plaintext keys must never appear in logs or responses."""

from __future__ import annotations

import re
from typing import Any

_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b")
_AUTH_HEADER_RE = re.compile(
    r"(?i)(Authorization:\s*)(ApiKey|Bearer)\s+\S+",
)


def redact_text(text: str, secrets: list[str] | None = None) -> str:
    """Replace known secrets and common credential patterns with [REDACTED]."""
    out = text
    for secret in secrets or []:
        if secret and secret in out:
            out = out.replace(secret, "[REDACTED]")
    out = _AUTH_HEADER_RE.sub(r"\1\2 [REDACTED]", out)
    out = _JWT_RE.sub("[REDACTED_JWT]", out)
    return out


def safe_error_message(exc: BaseException, secrets: list[str] | None = None) -> str:
    return redact_text(str(exc), secrets)[:500]


def assert_no_plaintext(payload: Any, secrets: list[str]) -> None:
    """Raise AssertionError if any secret appears in a JSON-serializable payload."""
    text = repr(payload)
    for secret in secrets:
        if secret and secret in text:
            raise AssertionError("plaintext secret leaked into response/log payload")
