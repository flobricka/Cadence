"""Application settings loaded from environment / `.env`."""

from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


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

    # Dedup tolerance: CSV vs FIT matching on (start_time, distance)
    dedup_time_tolerance_seconds: int = 90
    dedup_distance_tolerance_meters: float = 100.0

    backup_retention_days: int = 14

    # Garmin Connect Personal API (pull-based; scheduler off by default / in tests)
    garmin_api_base_url: str = "https://personal.connectapi.garmin.com"
    garmin_sync_enabled: bool = False
    garmin_sync_interval_minutes: int = 60
    garmin_sync_lookback_days: int = 14
    garmin_http_timeout_seconds: float = 30.0
    garmin_http_max_retries: int = 3
    garmin_token_refresh_buffer_minutes: int = 30

    @field_validator("cookie_samesite", mode="before")
    @classmethod
    def normalize_samesite(cls, value: object) -> str:
        normalized = str(value).lower()
        if normalized not in {"lax", "strict", "none"}:
            raise ValueError("COOKIE_SAMESITE must be lax, strict, or none")
        return normalized

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() in {"production", "prod"}


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
