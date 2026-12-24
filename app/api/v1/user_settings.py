"""Race goals and interface settings."""

from fastapi import APIRouter

from app.deps import AppSettings, CurrentUser, DbSession
from app.schemas.settings import SettingsOut, SettingsPatch
from app.services.user_settings import read_settings, save_settings

router = APIRouter(prefix="/settings", tags=["settings"])


@router.get("", response_model=SettingsOut)
async def get_user_settings(db: DbSession, settings: AppSettings, user: CurrentUser) -> SettingsOut:
    return await read_settings(db, settings, user.id)


@router.patch("", response_model=SettingsOut)
async def update_user_settings(
    body: SettingsPatch, db: DbSession, settings: AppSettings, user: CurrentUser
) -> SettingsOut:
    return await save_settings(db, settings, user.id, body)
