"""Application settings loaded from environment / `.env`."""

from functools import lru_cache
from typing import Literal, Self

from cryptography.fernet import Fernet
from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Documented placeholders from `.env.example` — never acceptable in production.
_PLACEHOLDER_SECRET_KEYS = frozenset(
    {
        "change-me-to-a-long-random-string",
        "replace-with-strong-secret",
        "secret",
        "changeme",
        "dev-secret",
        "test-secret-key-not-for-production",
        "ci-secret-key-not-for-production",
    }
)
_PLACEHOLDER_FERNET_KEYS = frozenset(
    {
        "replace-with-fernet-generate-key-output",
        "change-me",
        "changeme",
    }
)


class Settings(BaseSettings):
    """Runtime configuration for Cadence."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Cadence"
    app_env: str = "development"
    debug: bool = False
    secret_key: str = Field(min_length=16)
    fernet_key: str = Field(min_length=16)

    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"
    session_ttl_hours: int = 720
    session_cookie_name: str = "cadence_session"

    database_url: str = "postgresql+asyncpg://cadence:cadence@127.0.0.1:5432/cadence"

    target_5k_seconds: int = 1140
    target_10k_seconds: int = 2400
    target_hm_seconds: int = 5400

    # Dedup tolerance: CSV vs FIT/API matching on (start_time, distance, sport family).
    # Time covers second-level CSV rounding; distance floor pairs with 1% relative tol.
    dedup_time_tolerance_seconds: int = 120
    dedup_distance_tolerance_meters: float = 50.0

    backup_retention_days: int = 14

    # Garmin Connect Personal API (pull-based; scheduler off by default / in tests)
    garmin_api_base_url: str = "https://personal.connectapi.garmin.com"
    garmin_sync_enabled: bool = False
    garmin_sync_interval_minutes: int = 60
    garmin_sync_lookback_days: int = 14
    garmin_http_timeout_seconds: float = 30.0
    garmin_http_max_retries: int = 3
    garmin_token_refresh_buffer_minutes: int = 30

    # WebAuthn / passkeys (alongside Argon2id password fallback)
    webauthn_rp_id: str = "localhost"
    webauthn_rp_name: str = "Cadence"
    webauthn_origin: str = "http://localhost:5173"
    webauthn_challenge_ttl_seconds: int = 300

    # MCP server (separate auth surface; off by default)
    mcp_enabled: bool = False
    # Opt-in write tools (update_activity / create_coaching_proposal / upsert_training_plan)
    mcp_write_enabled: bool = False

    @field_validator("cookie_samesite", mode="before")
    @classmethod
    def normalize_samesite(cls, value: object) -> str:
        normalized = str(value).lower()
        if normalized not in {"lax", "strict", "none"}:
            raise ValueError("COOKIE_SAMESITE must be lax, strict, or none")
        return normalized

    @field_validator("webauthn_origin")
    @classmethod
    def normalize_origin(cls, value: str) -> str:
        origin = value.strip().rstrip("/")
        if not origin.startswith(("http://", "https://")):
            raise ValueError("WEBAUTHN_ORIGIN must be an absolute http(s) origin")
        return origin

    @field_validator("webauthn_rp_id")
    @classmethod
    def normalize_rp_id(cls, value: str) -> str:
        rp_id = value.strip().lower()
        if not rp_id:
            raise ValueError("WEBAUTHN_RP_ID must be non-empty")
        return rp_id

    @model_validator(mode="after")
    def enforce_production_hardening(self) -> Self:
        if not self.is_production:
            return self

        if not self.cookie_secure:
            raise ValueError("COOKIE_SECURE must be true when APP_ENV=production")

        secret = self.secret_key.strip()
        if secret.lower() in _PLACEHOLDER_SECRET_KEYS or len(secret) < 32:
            raise ValueError(
                "SECRET_KEY must be a strong non-placeholder value when APP_ENV=production"
            )

        fernet = self.fernet_key.strip()
        if fernet.lower() in _PLACEHOLDER_FERNET_KEYS:
            raise ValueError(
                "FERNET_KEY must be a non-placeholder Fernet key when APP_ENV=production"
            )
        try:
            Fernet(fernet.encode("utf-8"))
        except (ValueError, TypeError) as exc:
            raise ValueError(
                "FERNET_KEY must be a valid Fernet key when APP_ENV=production"
            ) from exc

        return self

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() in {"production", "prod"}


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
