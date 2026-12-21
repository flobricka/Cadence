"""Owner account model."""

from datetime import datetime

from sqlalchemy import DateTime, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    sessions = relationship("Session", back_populates="user", cascade="all, delete-orphan")
    webauthn_credentials = relationship(
        "WebAuthnCredential", back_populates="user", cascade="all, delete-orphan"
    )
    webauthn_challenges = relationship(
        "WebAuthnChallenge", back_populates="user", cascade="all, delete-orphan"
    )
    ai_proposals = relationship(
        "AiProposal", back_populates="user", cascade="all, delete-orphan"
    )
    mcp_tokens = relationship(
        "McpToken", back_populates="user", cascade="all, delete-orphan"
    )
