"""Garmin Workout Push connection — encrypted garminconnect session tokens."""

from datetime import datetime

from sqlalchemy import DateTime, LargeBinary, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

GARMIN_PUSH_STATUSES = ("connected", "pending_mfa", "expired", "disconnected")
GARMIN_PUSH_SOURCES = ("credentials", "token_bundle")


class GarminPushConnection(Base):
    """Single-user Garmin Connect workout-push session (Fernet-encrypted tokens)."""

    __tablename__ = "garmin_push_connections"

    id: Mapped[int] = mapped_column(primary_key=True)
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="disconnected"
    )
    source: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # Fernet ciphertext of JSON: tokens dump and/or pending MFA client_state.
    ciphertext: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    mfa_ticket: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Opaque notes for debugging (never secrets).
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
