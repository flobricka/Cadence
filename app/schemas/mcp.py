"""MCP token management and JSON-RPC schemas."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

MCP_SCOPES = (
    "read:activities",
    "read:prs",
    "read:plans",
    "read:health",
    "write:plans",
    "write:activities",
    "write:coaching",
)

McpScope = Literal[
    "read:activities",
    "read:prs",
    "read:plans",
    "read:health",
    "write:plans",
    "write:activities",
    "write:coaching",
]


class McpTokenCreate(BaseModel):
    label: str = Field(min_length=1, max_length=128)
    scopes: list[McpScope] = Field(min_length=1)
    expires_at: datetime | None = None

    @field_validator("label")
    @classmethod
    def strip_label(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("label must be non-empty")
        return cleaned

    @field_validator("scopes")
    @classmethod
    def unique_scopes(cls, value: list[McpScope]) -> list[McpScope]:
        deduped = list(dict.fromkeys(value))
        unknown = [scope for scope in deduped if scope not in MCP_SCOPES]
        if unknown:
            raise ValueError(f"unsupported scopes: {unknown}")
        return deduped


class McpTokenOut(BaseModel):
    id: int
    label: str
    token_prefix: str
    scopes: list[str]
    created_at: datetime
    last_used_at: datetime | None
    expires_at: datetime | None
    revoked_at: datetime | None

    model_config = {"from_attributes": True}


class McpTokenCreatedOut(McpTokenOut):
    """Creation response includes the plaintext token exactly once."""

    token: str


class McpTokenListOut(BaseModel):
    items: list[McpTokenOut]


class JsonRpcRequest(BaseModel):
    jsonrpc: Literal["2.0"] = "2.0"
    id: int | str | None = None
    method: str
    params: dict[str, Any] | list[Any] | None = None


class JsonRpcError(BaseModel):
    code: int
    message: str
    data: Any | None = None


class JsonRpcResponse(BaseModel):
    jsonrpc: Literal["2.0"] = "2.0"
    id: int | str | None = None
    result: Any | None = None
    error: JsonRpcError | None = None
