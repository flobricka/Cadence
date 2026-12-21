"""Aggregate API v1 router.

Auth floor: every `/api/v1/*` route except `/health` and `/auth/login` (and
`/auth/logout`, which clears cookies even for expired sessions) requires a
valid session via the `CurrentUser` dependency on each handler.
"""

from fastapi import APIRouter

from app.api.v1 import (
    activities,
    analytics,
    auth,
    export,
    garmin,
    health,
    imports,
    prs,
    training_plans,
)

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(activities.router)
api_router.include_router(imports.router)
api_router.include_router(prs.router)
api_router.include_router(analytics.router)
api_router.include_router(export.router)
api_router.include_router(training_plans.router)
api_router.include_router(garmin.router)
