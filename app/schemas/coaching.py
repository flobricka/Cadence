"""Schemas for review-before-apply AI coaching proposals."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

ProposalStatus = Literal["pending", "accepted", "rejected", "undone"]

SESSION_EDITABLE_FIELDS = (
    "week_number",
    "day_of_week",
    "focus",
    "planned_distance_m",
    "planned_duration_s",
    "zones",
    "notes",
    "completed_activity_id",
)


class SessionFieldPatch(BaseModel):
    """Sparse before/after fields for a planned session."""

    week_number: int | None = None
    day_of_week: int | None = None
    focus: str | None = None
    planned_distance_m: float | None = None
    planned_duration_s: float | None = None
    zones: str | None = None
    notes: str | None = None
    completed_activity_id: int | None = None
    # Optional display-only coaching fields (not persisted on the session row)
    target_pace_s_per_km: float | None = None
    scheduled_date: str | None = None


class ProposedSessionChange(BaseModel):
    session_id: int
    before: dict[str, Any] = Field(default_factory=dict)
    after: dict[str, Any] = Field(default_factory=dict)


class EvidenceItem(BaseModel):
    type: str
    label: str
    detail: str | None = None
    value: float | str | int | None = None
    activity_id: int | None = None
    day: str | None = None


class AiProposalCreate(BaseModel):
    training_plan_id: int | None = None
    title: str = Field(min_length=1, max_length=255)
    summary: str = Field(min_length=1)
    reason: str = Field(min_length=1)
    evidence: list[dict[str, Any]] = Field(default_factory=list)
    proposed_changes: list[ProposedSessionChange] = Field(default_factory=list)


class AiProposalRejectRequest(BaseModel):
    rejection_note: str | None = None


class AiProposalOut(BaseModel):
    id: int
    user_id: int
    training_plan_id: int | None
    status: ProposalStatus
    title: str
    summary: str
    reason: str
    evidence: list[dict[str, Any]]
    proposed_changes: list[dict[str, Any]]
    previous_snapshot: dict[str, Any] | None
    rejection_note: str | None
    created_at: datetime
    reviewed_at: datetime | None
    undone_at: datetime | None

    model_config = {"from_attributes": True}


class AiProposalListOut(BaseModel):
    items: list[AiProposalOut]
    total: int


class AiProposalGenerateOut(BaseModel):
    items: list[AiProposalOut]
    created: int
    detail: str
