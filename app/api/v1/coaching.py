"""Review-before-apply AI coaching proposal endpoints."""

from typing import NoReturn

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, select

from app.deps import CurrentUser, DbSession
from app.models.ai_proposal import AiProposal
from app.schemas.coaching import (
    AiProposalCreate,
    AiProposalGenerateOut,
    AiProposalListOut,
    AiProposalOut,
    AiProposalRejectRequest,
)
from app.services import coaching as coaching_service

router = APIRouter(prefix="/coaching/proposals", tags=["coaching"])


def _raise(exc: coaching_service.CoachingError) -> NoReturn:
    raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.get("", response_model=AiProposalListOut)
async def list_proposals(
    db: DbSession,
    user: CurrentUser,
    status_filter: str | None = Query(None, alias="status"),
) -> AiProposalListOut:
    filters = [AiProposal.user_id == user.id]
    if status_filter:
        filters.append(AiProposal.status == status_filter)

    count_stmt = select(func.count()).select_from(AiProposal)
    list_stmt = select(AiProposal).order_by(
        AiProposal.created_at.desc(),
        AiProposal.id.desc(),
    )
    for f in filters:
        count_stmt = count_stmt.where(f)
        list_stmt = list_stmt.where(f)

    total = int((await db.execute(count_stmt)).scalar_one())
    rows = list((await db.execute(list_stmt)).scalars().all())
    return AiProposalListOut(
        items=[AiProposalOut.model_validate(r) for r in rows],
        total=total,
    )


@router.post("", response_model=AiProposalOut, status_code=status.HTTP_201_CREATED)
async def create_proposal(
    body: AiProposalCreate,
    db: DbSession,
    user: CurrentUser,
) -> AiProposalOut:
    try:
        proposal = await coaching_service.create_proposal(db, user, body)
    except coaching_service.CoachingError as exc:
        _raise(exc)
    return AiProposalOut.model_validate(proposal)


@router.post("/generate", response_model=AiProposalGenerateOut)
async def generate_proposals(
    db: DbSession,
    user: CurrentUser,
) -> AiProposalGenerateOut:
    """Run the local deterministic coaching analyzer.

    Never mutates training_plans / training_plan_sessions — only inserts
    pending ai_proposals rows.
    """
    created = await coaching_service.generate_proposals(db, user)
    return AiProposalGenerateOut(
        items=[AiProposalOut.model_validate(p) for p in created],
        created=len(created),
        detail=(
            f"Created {len(created)} pending proposal(s)"
            if created
            else "No new coaching signals detected"
        ),
    )


@router.post("/{proposal_id}/accept", response_model=AiProposalOut)
async def accept_proposal(
    proposal_id: int,
    db: DbSession,
    user: CurrentUser,
) -> AiProposalOut:
    try:
        proposal = await coaching_service.accept_proposal(db, user, proposal_id)
    except coaching_service.CoachingError as exc:
        _raise(exc)
    return AiProposalOut.model_validate(proposal)


@router.post("/{proposal_id}/reject", response_model=AiProposalOut)
async def reject_proposal(
    proposal_id: int,
    db: DbSession,
    user: CurrentUser,
    body: AiProposalRejectRequest | None = None,
) -> AiProposalOut:
    note = body.rejection_note if body else None
    try:
        proposal = await coaching_service.reject_proposal(
            db, user, proposal_id, rejection_note=note
        )
    except coaching_service.CoachingError as exc:
        _raise(exc)
    return AiProposalOut.model_validate(proposal)


@router.post("/{proposal_id}/undo", response_model=AiProposalOut)
async def undo_proposal(
    proposal_id: int,
    db: DbSession,
    user: CurrentUser,
) -> AiProposalOut:
    try:
        proposal = await coaching_service.undo_proposal(db, user, proposal_id)
    except coaching_service.CoachingError as exc:
        _raise(exc)
    return AiProposalOut.model_validate(proposal)
