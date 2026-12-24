"""Read and save the owner's goals and interface settings."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models.user_settings import UserSettings
from app.schemas.settings import (
    DEFAULT_OVERVIEW,
    InterfaceSettings,
    RaceGoal,
    RaceLabel,
    SettingsOut,
    SettingsPatch,
)


def _environment_goals(settings: Settings) -> dict[RaceLabel, RaceGoal]:
    return {
        "5K": RaceGoal(target_time_s=settings.target_5k_seconds),
        "10K": RaceGoal(target_time_s=settings.target_10k_seconds),
        "Half Marathon": RaceGoal(target_time_s=settings.target_hm_seconds),
    }


async def race_goals(
    db: AsyncSession, settings: Settings, *, user_id: int | None = None
) -> dict[RaceLabel, RaceGoal]:
    """Goals saved in the app, over the ones from the environment.

    Cadence has one owner, so callers without a user (MCP) get theirs.
    """
    stmt = select(UserSettings).order_by(UserSettings.user_id).limit(1)
    if user_id is not None:
        stmt = stmt.where(UserSettings.user_id == user_id)
    row = (await db.execute(stmt)).scalar_one_or_none()
    goals = _environment_goals(settings)
    if row is not None:
        for label in goals:
            saved = row.goals.get(label)
            if saved:
                goals[label] = RaceGoal.model_validate(saved)
    return goals


def _interface(raw: dict[str, Any]) -> InterfaceSettings:
    interface = InterfaceSettings.model_validate(raw)
    # A block added in a later release joins the end instead of going missing.
    present = {block.id for block in interface.overview}
    interface.overview.extend(b for b in DEFAULT_OVERVIEW if b.id not in present)
    return interface


async def read_settings(db: AsyncSession, settings: Settings, user_id: int) -> SettingsOut:
    row = await db.get(UserSettings, user_id)
    return SettingsOut(
        goals=await race_goals(db, settings, user_id=user_id),
        interface=_interface(row.interface if row else {}),
    )


async def save_settings(
    db: AsyncSession, settings: Settings, user_id: int, patch: SettingsPatch
) -> SettingsOut:
    row = await db.get(UserSettings, user_id)
    if row is None:
        row = UserSettings(user_id=user_id, goals={}, interface={})
        db.add(row)
    # Assign new dicts: SQLAlchemy does not see changes made inside a JSON value.
    if patch.goals:
        row.goals = {
            **row.goals,
            **{label: goal.model_dump(mode="json") for label, goal in patch.goals.items()},
        }
    if patch.interface:
        row.interface = {
            **row.interface,
            **patch.interface.model_dump(mode="json", exclude_none=True),
        }
    await db.flush()
    return await read_settings(db, settings, user_id)
