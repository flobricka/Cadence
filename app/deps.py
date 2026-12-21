"""FastAPI dependencies."""

from collections.abc import AsyncGenerator
from typing import Annotated

from fastapi import Cookie, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.db import SessionLocal
from app.models.session import Session
from app.models.user import User
from app.services.auth import resolve_session


async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    async with SessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise


DbSession = Annotated[AsyncSession, Depends(get_db_session)]
AppSettings = Annotated[Settings, Depends(get_settings)]


async def get_optional_session(
    request: Request,
    db: DbSession,
    settings: AppSettings,
) -> Session | None:
    token = request.cookies.get(settings.session_cookie_name)
    return await resolve_session(db, token)


async def require_user(
    request: Request,
    db: DbSession,
    settings: AppSettings,
) -> User:
    token = request.cookies.get(settings.session_cookie_name)
    db_session = await resolve_session(db, token)
    if db_session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    user = db_session.user
    if not isinstance(user, User):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    return user


CurrentUser = Annotated[User, Depends(require_user)]
OptionalSession = Annotated[Session | None, Depends(get_optional_session)]


def session_cookie_params(settings: Settings) -> dict[str, object]:
    return {
        "key": settings.session_cookie_name,
        "httponly": True,
        "secure": settings.cookie_secure,
        "samesite": settings.cookie_samesite,
        "path": "/",
        "max_age": settings.session_ttl_hours * 3600,
    }


# Re-export Cookie for type checkers that want explicit cookie deps
__all__ = [
    "AppSettings",
    "CurrentUser",
    "DbSession",
    "OptionalSession",
    "get_db_session",
    "require_user",
    "session_cookie_params",
    "Cookie",
]
