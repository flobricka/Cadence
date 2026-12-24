"""Aggregate API v1 router.

Auth floor: every `/api/v1/*` route except `/health`, `/auth/login`,
`/auth/logout`, and unauthenticated passkey login options/verify requires a
valid session via the `CurrentUser` dependency on each handler.
"""

from fastapi import APIRouter

from app.api.v1 import (
    activities,
    analytics,
    auth,
    coaching,
    dashboard,
    export,
    garmin,
    garmin_push,
    health,
    imports,
    mcp_tokens,
    passkeys,
    prs,
    training_plans,
    user_settings,
)

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(passkeys.router)
api_router.include_router(activities.router)
api_router.include_router(imports.router)
api_router.include_router(prs.router)
api_router.include_router(analytics.router)
api_router.include_router(dashboard.router)
api_router.include_router(export.router)
api_router.include_router(training_plans.router)
api_router.include_router(coaching.router)
api_router.include_router(garmin.router)
api_router.include_router(garmin_push.router)
api_router.include_router(mcp_tokens.router)
api_router.include_router(user_settings.router)
