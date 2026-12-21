"""Authentication and server-backed session management."""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import Settings, get_settings
from app.models.session import Session
from app.models.user import User
from app.security.passwords import hash_password, needs_rehash, verify_password


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


async def get_user_by_username(session: AsyncSession, username: str) -> User | None:
    result = await session.execute(select(User).where(User.username == username))
    return result.scalar_one_or_none()


async def create_or_rotate_owner(
    session: AsyncSession,
    *,
    username: str,
    password: str,
    display_name: str | None = None,
) -> User:
    """Bootstrap single-user owner account (create or rotate password)."""
    user = await get_user_by_username(session, username)
    if user is None:
        # Enforce single-user: refuse if any other user exists
        existing = (await session.execute(select(User).limit(1))).scalar_one_or_none()
        if existing is not None:
            raise ValueError(
                f"Owner already exists as '{existing.username}'. "
                "Pass the existing username to rotate the password."
            )
        user = User(
            username=username,
            password_hash=hash_password(password),
            display_name=display_name or username,
        )
        session.add(user)
    else:
        user.password_hash = hash_password(password)
        if display_name:
            user.display_name = display_name
        # Invalidate existing sessions on password rotate
        await session.execute(delete(Session).where(Session.user_id == user.id))
    await session.flush()
    return user


async def authenticate(
    session: AsyncSession,
    *,
    username: str,
    password: str,
) -> User | None:
    user = await get_user_by_username(session, username)
    if user is None:
        return None
    if not verify_password(user.password_hash, password):
        return None
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
        await session.flush()
    return user


async def create_session(
    session: AsyncSession,
    user: User,
    *,
    user_agent: str | None = None,
    ip_address: str | None = None,
    settings: Settings | None = None,
) -> tuple[Session, str]:
    cfg = settings or get_settings()
    raw_token = secrets.token_urlsafe(32)
    now = datetime.now(UTC)
    db_session = Session(
        user_id=user.id,
        token_hash=_hash_token(raw_token),
        expires_at=now + timedelta(hours=cfg.session_ttl_hours),
        last_seen_at=now,
        user_agent=(user_agent or "")[:512] or None,
        ip_address=(ip_address or "")[:64] or None,
    )
    session.add(db_session)
    await session.flush()
    return db_session, raw_token


async def resolve_session(
    session: AsyncSession,
    raw_token: str | None,
) -> Session | None:
    if not raw_token:
        return None
    token_hash = _hash_token(raw_token)
    result = await session.execute(
        select(Session)
        .options(selectinload(Session.user))
        .where(Session.token_hash == token_hash)
    )
    db_session = result.scalar_one_or_none()
    if db_session is None:
        return None
    now = datetime.now(UTC)
    expires = db_session.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if expires <= now:
        await session.delete(db_session)
        await session.flush()
        return None
    db_session.last_seen_at = now
    await session.flush()
    return db_session


async def destroy_session(session: AsyncSession, raw_token: str | None) -> bool:
    if not raw_token:
        return False
    token_hash = _hash_token(raw_token)
    result = await session.execute(select(Session).where(Session.token_hash == token_hash))
    db_session = result.scalar_one_or_none()
    if db_session is None:
        return False
    await session.delete(db_session)
    await session.flush()
    return True
