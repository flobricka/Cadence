"""FastAPI application entrypoint."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app import __version__
from app.api.mcp import router as mcp_router
from app.api.v1.router import api_router
from app.config import get_settings
from app.security.headers import SecurityHeadersMiddleware
from app.services.garmin.scheduler import start_scheduler, stop_scheduler


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    # Settings are validated at import/startup via get_settings()
    get_settings()
    start_scheduler()
    try:
        yield
    finally:
        await stop_scheduler()


def create_app() -> FastAPI:
    settings = get_settings()
    application = FastAPI(
        title=settings.app_name,
        version=__version__,
        lifespan=lifespan,
        docs_url="/api/docs" if settings.debug else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if settings.debug else None,
    )
    application.add_middleware(SecurityHeadersMiddleware)
    application.include_router(api_router)
    # Separate auth surface (scoped Bearer) — not under /api/v1 session cookie floor
    application.include_router(mcp_router)
    return application


app = create_app()
