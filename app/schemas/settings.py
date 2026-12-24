"""Saved race goals and interface settings."""

from datetime import date
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

RaceLabel = Literal["5K", "10K", "Half Marathon"]
BlockId = Literal["week", "twelve", "goals", "latest", "beats", "archive"]

RACE_METRES: dict[str, float] = {"5K": 5000.0, "10K": 10000.0, "Half Marathon": 21097.5}

# Faster than any human, slower than a walk: outside this it is a typo.
_FASTEST_S_PER_KM = 140
_SLOWEST_S_PER_KM = 900


class RaceGoal(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_time_s: int = Field(gt=0)
    race_date: date | None = None


class OverviewBlock(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: BlockId
    wide: bool = True
    hidden: bool = False


DEFAULT_OVERVIEW: list[OverviewBlock] = [
    OverviewBlock(id="week", wide=False),
    OverviewBlock(id="twelve", wide=False),
    OverviewBlock(id="goals"),
    OverviewBlock(id="latest"),
    OverviewBlock(id="beats"),
    OverviewBlock(id="archive"),
]


class InterfaceSettings(BaseModel):
    kit: Literal["munich", "lilac", "tartan", "cinder"] = "munich"
    motion: Literal["full", "calm", "off"] = "full"
    unit: Literal["km", "mi"] = "km"
    overview: list[OverviewBlock] = Field(default_factory=lambda: list(DEFAULT_OVERVIEW))
    # Best times already celebrated, so a new one is announced exactly once.
    seen_bests: dict[RaceLabel, float] | None = None


class SettingsOut(BaseModel):
    goals: dict[RaceLabel, RaceGoal]
    interface: InterfaceSettings


class InterfacePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kit: Literal["munich", "lilac", "tartan", "cinder"] | None = None
    motion: Literal["full", "calm", "off"] | None = None
    unit: Literal["km", "mi"] | None = None
    overview: list[OverviewBlock] | None = None
    seen_bests: dict[RaceLabel, float] | None = None

    @model_validator(mode="after")
    def each_block_once(self) -> Self:
        if self.overview is not None:
            ids = [block.id for block in self.overview]
            if len(ids) != len(set(ids)):
                raise ValueError("Each overview block can appear only once")
        return self


class SettingsPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goals: dict[RaceLabel, RaceGoal] | None = None
    interface: InterfacePatch | None = None

    @model_validator(mode="after")
    def plausible_goals(self) -> Self:
        for label, goal in (self.goals or {}).items():
            pace = goal.target_time_s / (RACE_METRES[label] / 1000.0)
            if not _FASTEST_S_PER_KM <= pace <= _SLOWEST_S_PER_KM:
                raise ValueError(f"That goal time is not possible for the {label}")
        return self
