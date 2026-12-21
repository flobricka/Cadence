"""Session-authenticated MCP token management (not Bearer-gated)."""

from fastapi import APIRouter, HTTPException, status

from app.deps import CurrentUser, DbSession
from app.schemas.mcp import McpTokenCreate, McpTokenCreatedOut, McpTokenListOut, McpTokenOut
from app.services import mcp_tokens as mcp_token_service

router = APIRouter(prefix="/mcp/tokens", tags=["mcp-tokens"])


@router.get("", response_model=McpTokenListOut)
async def list_mcp_tokens(
    db: DbSession,
    user: CurrentUser,
) -> McpTokenListOut:
    items = await mcp_token_service.list_tokens_for_user(db, user.id)
    return McpTokenListOut(items=[McpTokenOut.model_validate(item) for item in items])


@router.post("", response_model=McpTokenCreatedOut, status_code=status.HTTP_201_CREATED)
async def create_mcp_token(
    body: McpTokenCreate,
    db: DbSession,
    user: CurrentUser,
) -> McpTokenCreatedOut:
    try:
        token, plaintext = await mcp_token_service.create_token(
            db,
            user,
            label=body.label,
            scopes=list(body.scopes),
            expires_at=body.expires_at,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    out = McpTokenOut.model_validate(token)
    return McpTokenCreatedOut(**out.model_dump(), token=plaintext)


@router.delete("/{token_id}", response_model=McpTokenOut)
async def revoke_mcp_token(
    token_id: int,
    db: DbSession,
    user: CurrentUser,
) -> McpTokenOut:
    token = await mcp_token_service.revoke_token(db, user, token_id)
    if token is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP token not found")
    return McpTokenOut.model_validate(token)
