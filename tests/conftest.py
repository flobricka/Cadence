"""Pytest fixtures — isolated Postgres schema per test."""

from __future__ import annotations

import os
from collections.abc import AsyncGenerator

import pytest
import pytest_asyncio
from cryptography.fernet import Fernet
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# Ensure settings resolve before app import
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("DEBUG", "false")
os.environ.setdefault("SECRET_KEY", "test-secret-key-not-for-production")
os.environ.setdefault("FERNET_KEY", Fernet.generate_key().decode())
os.environ.setdefault("COOKIE_SECURE", "false")
os.environ.setdefault("GARMIN_SYNC_ENABLED", "false")
os.environ.setdefault("WEBAUTHN_RP_ID", "localhost")
os.environ.setdefault("WEBAUTHN_RP_NAME", "Cadence")
os.environ.setdefault("WEBAUTHN_ORIGIN", "http://test")
os.environ.setdefault("WEBAUTHN_CHALLENGE_TTL_SECONDS", "300")
os.environ.setdefault("MCP_ENABLED", "false")
os.environ.setdefault("MCP_WRITE_ENABLED", "false")
os.environ.setdefault(
    "DATABASE_URL",
    "postgresql+asyncpg://cadence:cadence@127.0.0.1:5432/cadence_test",
)

from app.config import get_settings  # noqa: E402
from app.db import Base  # noqa: E402
from app.deps import get_db_session  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models import *  # noqa: E402, F401, F403
from app.security.rate_limit import (  # noqa: E402
    login_rate_limiter,
    passkey_login_rate_limiter,
)
from app.services.auth import create_or_rotate_owner  # noqa: E402

get_settings.cache_clear()


@pytest.fixture(autouse=True)
def _reset_auth_rate_limiters() -> None:
    """Keep auth rate limiters from interfering across tests."""
    login_rate_limiter.configure(max_requests=10, window_seconds=60.0)
    passkey_login_rate_limiter.configure(max_requests=10, window_seconds=60.0)
    yield
    login_rate_limiter.configure(max_requests=10, window_seconds=60.0)
    passkey_login_rate_limiter.configure(max_requests=10, window_seconds=60.0)



@pytest.fixture(scope="session")
def database_url() -> str:
    return os.environ["DATABASE_URL"]


@pytest_asyncio.fixture
async def engine(database_url: str):
    eng = create_async_engine(database_url, pool_pre_ping=True)
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield eng
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await eng.dispose()


@pytest_asyncio.fixture
async def db_session(engine) -> AsyncGenerator[AsyncSession, None]:
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, class_=AsyncSession)
    async with factory() as session:
        yield session
        await session.rollback()


@pytest_asyncio.fixture
async def owner(db_session: AsyncSession):
    user = await create_or_rotate_owner(
        db_session,
        username="florian",
        password="correct-horse-battery",
        display_name="Florian",
    )
    await db_session.commit()
    return user


@pytest_asyncio.fixture
async def client(engine, owner) -> AsyncGenerator[AsyncClient, None]:
    factory = async_sessionmaker(bind=engine, expire_on_commit=False, class_=AsyncSession)
    app = create_app()

    async def _override() -> AsyncGenerator[AsyncSession, None]:
        async with factory() as session:
            try:
                yield session
                await session.commit()
            except Exception:
                await session.rollback()
                raise

    app.dependency_overrides[get_db_session] = _override
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()


@pytest_asyncio.fixture
async def auth_client(client: AsyncClient) -> AsyncClient:
    response = await client.post(
        "/api/v1/auth/login",
        json={"username": "florian", "password": "correct-horse-battery"},
    )
    assert response.status_code == 200, response.text
    return client


@pytest.fixture
def sample_csv() -> str:
    return (
        "Activity Type,Date,Title,Distance,Calories,Time,Avg HR,Max HR,"
        "Avg Pace,Best Pace,Total Ascent,Total Descent,Avg Run Cadence,"
        "Max Run Cadence,Moving Time,Activity ID\n"
        "Running,2024-06-01 07:30:00,Morning 5K,5.02,320,0:24:10,148,172,"
        "4:48,4:12,42,--,164,178,0:23:55,1001\n"
        "Running,2024-06-08 08:00:00,Tempo 10K,10.05,620,0:42:30,155,178,"
        "4:13,3:55,88,12,170,182,0:42:00,1002\n"
        "Running,2024-06-15 09:00:00,Long Run,21.20,1450,1:38:00,150,168,"
        "4:37,--,210,40,162,174,1:36:30,1003\n"
        "Cycling,2024-06-16 10:00:00,Easy Spin,30.00,500,1:10:00,120,140,"
        "--,--,150,--,--,--,1:10:00,--\n"
    )
