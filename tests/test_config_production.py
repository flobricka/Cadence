"""Production startup hardening for Settings."""

from __future__ import annotations

import pytest
from app.config import Settings
from cryptography.fernet import Fernet
from pydantic import ValidationError


def _base_kwargs(**overrides: object) -> dict[str, object]:
    data: dict[str, object] = {
        "app_env": "production",
        "secret_key": "a-sufficiently-long-production-secret-key-32+",
        "fernet_key": Fernet.generate_key().decode(),
        "cookie_secure": True,
        "webauthn_rp_id": "cadence.example.com",
        "webauthn_origin": "https://cadence.example.com",
        "database_url": "postgresql+asyncpg://cadence:strong@db:5432/cadence",
    }
    data.update(overrides)
    return data


def test_production_accepts_hardened_settings() -> None:
    settings = Settings(**_base_kwargs())  # type: ignore[arg-type]
    assert settings.is_production
    assert settings.cookie_secure is True


def test_production_rejects_cookie_secure_false() -> None:
    with pytest.raises(ValidationError) as exc_info:
        Settings(**_base_kwargs(cookie_secure=False))  # type: ignore[arg-type]
    assert "COOKIE_SECURE" in str(exc_info.value)


def test_production_rejects_placeholder_secret_key() -> None:
    with pytest.raises(ValidationError) as exc_info:
        Settings(**_base_kwargs(secret_key="change-me-to-a-long-random-string"))  # type: ignore[arg-type]
    assert "SECRET_KEY" in str(exc_info.value)


def test_production_rejects_short_secret_key() -> None:
    with pytest.raises(ValidationError) as exc_info:
        Settings(**_base_kwargs(secret_key="only-sixteen-chr"))  # type: ignore[arg-type]
    assert "SECRET_KEY" in str(exc_info.value)


def test_production_rejects_placeholder_fernet_key() -> None:
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            **_base_kwargs(fernet_key="replace-with-fernet-generate-key-output")  # type: ignore[arg-type]
        )
    assert "FERNET_KEY" in str(exc_info.value)


def test_production_rejects_invalid_fernet_key() -> None:
    with pytest.raises(ValidationError) as exc_info:
        Settings(**_base_kwargs(fernet_key="not-a-valid-fernet-key-value!!"))  # type: ignore[arg-type]
    assert "FERNET_KEY" in str(exc_info.value)


def test_non_production_allows_insecure_dev_defaults() -> None:
    settings = Settings(
        **_base_kwargs(  # type: ignore[arg-type]
            app_env="development",
            cookie_secure=False,
            secret_key="change-me-to-a-long-random-string",
            fernet_key="replace-with-fernet-generate-key-output",
        )
    )
    assert not settings.is_production
    assert settings.cookie_secure is False
