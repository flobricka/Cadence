"""Scoped MCP Bearer token lifecycle (create / list / revoke / authenticate)."""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.mcp_token import McpToken
from app.models.user import User
from app.schemas.mcp import MCP_SCOPES, McpScope

TOKEN_PREFIX_LITERAL = "cad_mcp_"
TOKEN_PREFIX_DISPLAY_LEN = 12


class McpAuthError(Exception):
    """Raised when a Bearer token is missing, invalid, revoked, or expired."""

    def __init__(self, detail: str = "Invalid or missing MCP token") -> None:
        self.detail = detail
        super().__init__(detail)


class McpScopeError(Exception):
    """Raised when a token lacks a required scope for a tool call."""

    def __init__(self, required: str) -> None:
        self.required = required
        self.detail = f"MCP token missing required scope: {required}"
        super().__init__(self.detail)


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _generate_plaintext() -> str:
    # cad_mcp_ + url-safe secret; total prefix for display stays first 12 chars.
    return f"{TOKEN_PREFIX_LITERAL}{secrets.token_urlsafe(32)}"


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt


def token_is_active(token: McpToken, *, now: datetime | None = None) -> bool:
    moment = now or datetime.now(UTC)
    if token.revoked_at is not None:
        return False
    expires = _aware(token.expires_at)
    return not (expires is not None and expires <= moment)


def require_scope(token: McpToken, scope: McpScope | str) -> None:
    scopes = {str(s) for s in (token.scopes or [])}
    if scope not in scopes:
        raise McpScopeError(str(scope))


async def create_token(
    session: AsyncSession,
    user: User,
    *,
    label: str,
    scopes: list[McpScope] | list[str],
    expires_at: datetime | None = None,
) -> tuple[McpToken, str]:
    normalized = list(dict.fromkeys(str(s) for s in scopes))
    unknown = [s for s in normalized if s not in MCP_SCOPES]
    if unknown:
        raise ValueError(f"unsupported scopes: {unknown}")
    if not normalized:
        raise ValueError("at least one scope is required")

    raw = _generate_plaintext()
    token = McpToken(
        user_id=user.id,
        label=label.strip(),
        token_prefix=raw[:TOKEN_PREFIX_DISPLAY_LEN],
        token_hash=hash_token(raw),
        scopes=normalized,
        expires_at=_aware(expires_at),
    )
    session.add(token)
    await session.flush()
    return token, raw


async def list_tokens_for_user(session: AsyncSession, user_id: int) -> list[McpToken]:
    result = await session.execute(
        select(McpToken)
        .where(McpToken.user_id == user_id)
        .order_by(McpToken.created_at.desc(), McpToken.id.desc())
    )
    return list(result.scalars().all())


async def revoke_token(session: AsyncSession, user: User, token_id: int) -> McpToken | None:
    result = await session.execute(
        select(McpToken).where(McpToken.id == token_id, McpToken.user_id == user.id)
    )
    token = result.scalar_one_or_none()
    if token is None:
        return None
    if token.revoked_at is None:
        token.revoked_at = datetime.now(UTC)
        await session.flush()
    return token


async def authenticate_bearer(
    session: AsyncSession,
    authorization: str | None,
) -> McpToken:
    if not authorization:
        raise McpAuthError("Missing Authorization Bearer token")
    scheme, _, value = authorization.partition(" ")
    if scheme.lower() != "bearer" or not value.strip():
        raise McpAuthError("Authorization header must be Bearer <token>")

    raw = value.strip()
    digest = hash_token(raw)
    result = await session.execute(
        select(McpToken)
        .options(selectinload(McpToken.user))
        .where(McpToken.token_hash == digest)
    )
    token = result.scalar_one_or_none()
    if token is None:
        # Constant-time compare against a dummy digest so missing tokens do not
        # short-circuit differently from a hash mismatch path.
        secrets.compare_digest(digest, "0" * 64)
        raise McpAuthError("Invalid or missing MCP token")

    # Constant-time confirmation of the stored hash (defense in depth).
    if not secrets.compare_digest(token.token_hash, digest):
        raise McpAuthError("Invalid or missing MCP token")

    now = datetime.now(UTC)
    if token.revoked_at is not None:
        raise McpAuthError("MCP token has been revoked")
    expires = _aware(token.expires_at)
    if expires is not None and expires <= now:
        raise McpAuthError("MCP token has expired")

    token.last_used_at = now
    await session.flush()
    return token
