"""MCP JSON-RPC 2.0 / Streamable HTTP endpoint at /mcp.

Euclid guardrail: never expose MCP unauthenticated on public HTTPS.
Gated by MCP_ENABLED (404 when false) AND a valid scoped Bearer token.
Write tools additionally require MCP_WRITE_ENABLED (default false).
"""

from __future__ import annotations

import json
import logging
from typing import Any

from fastapi import APIRouter, Header, Request, Response, status
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.deps import DbSession
from app.schemas.mcp import JsonRpcError, JsonRpcResponse
from app.services import mcp_tokens as mcp_token_service
from app.services import mcp_tools
from app.services.mcp_tokens import McpAuthError, McpScopeError
from app.services.mcp_tools import McpWriteDisabledError

logger = logging.getLogger(__name__)

router = APIRouter(tags=["mcp"])

SERVER_INFO = {
    "name": "cadence",
    "version": "0.1.0",
    "title": "Cadence MCP",
}

PROTOCOL_VERSION = "2024-11-05"

# JSON-RPC error codes
PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603
# Application / auth codes (MCP-friendly range)
AUTH_ERROR = -32001
FORBIDDEN_SCOPE = -32003
WRITE_DISABLED = -32003


def _rpc_error(
    *,
    id_: int | str | None,
    code: int,
    message: str,
    data: Any | None = None,
    http_status: int = status.HTTP_200_OK,
) -> JSONResponse:
    body = JsonRpcResponse(
        id=id_,
        error=JsonRpcError(code=code, message=message, data=data),
    ).model_dump(exclude_none=True)
    return JSONResponse(status_code=http_status, content=body)


def _rpc_result(*, id_: int | str | None, result: Any) -> JSONResponse:
    body = JsonRpcResponse(id=id_, result=result).model_dump(exclude_none=True)
    return JSONResponse(status_code=status.HTTP_200_OK, content=body)


def _tool_content(payload: dict[str, Any]) -> dict[str, Any]:
    return {
        "content": [
            {
                "type": "text",
                "text": json.dumps(payload, default=str, separators=(",", ":")),
            }
        ],
        "structuredContent": payload,
        "isError": False,
    }


def _tool_error(message: str) -> dict[str, Any]:
    return {
        "content": [{"type": "text", "text": message}],
        "isError": True,
    }


@router.api_route("/mcp", methods=["GET", "POST", "DELETE"])
async def mcp_endpoint(
    request: Request,
    db: DbSession,
    authorization: str | None = Header(default=None),
) -> Response:
    settings = get_settings()
    if not settings.mcp_enabled:
        return JSONResponse(
            status_code=status.HTTP_404_NOT_FOUND,
            content={"detail": "MCP server is disabled"},
        )

    try:
        token = await mcp_token_service.authenticate_bearer(db, authorization)
    except McpAuthError as exc:
        return JSONResponse(
            status_code=status.HTTP_401_UNAUTHORIZED,
            content={"detail": exc.detail},
            headers={"WWW-Authenticate": "Bearer"},
        )

    if request.method == "GET":
        # Streamable HTTP may open an SSE stream; Cadence is request/response only.
        return JSONResponse(
            status_code=status.HTTP_405_METHOD_NOT_ALLOWED,
            content={
                "detail": (
                    "Cadence MCP is request/response JSON-RPC over POST. "
                    "SSE streaming is not enabled."
                )
            },
        )

    if request.method == "DELETE":
        # Session teardown (Streamable HTTP) — no server-side session to clear.
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    try:
        payload = await request.json()
    except Exception:
        return _rpc_error(
            id_=None,
            code=PARSE_ERROR,
            message="Parse error",
            http_status=status.HTTP_400_BAD_REQUEST,
        )

    if isinstance(payload, list):
        if not payload:
            return _rpc_error(
                id_=None,
                code=INVALID_REQUEST,
                message="Empty batch not allowed",
                http_status=status.HTTP_400_BAD_REQUEST,
            )
        responses: list[dict[str, Any]] = []
        for item in payload:
            resp = await _dispatch_one(db, token, item, settings=settings)
            if resp is not None:
                responses.append(resp)
        if not responses:
            return Response(status_code=status.HTTP_202_ACCEPTED)
        return JSONResponse(status_code=status.HTTP_200_OK, content=responses)

    if not isinstance(payload, dict):
        return _rpc_error(
            id_=None,
            code=INVALID_REQUEST,
            message="Request must be a JSON object",
            http_status=status.HTTP_400_BAD_REQUEST,
        )

    single = await _dispatch_one(db, token, payload, settings=settings)
    if single is None:
        return Response(status_code=status.HTTP_202_ACCEPTED)
    return JSONResponse(status_code=status.HTTP_200_OK, content=single)


async def _dispatch_one(
    db: DbSession,
    token: Any,
    payload: Any,
    *,
    settings: Any,
) -> dict[str, Any] | None:
    if not isinstance(payload, dict):
        return JsonRpcResponse(
            id=None,
            error=JsonRpcError(code=INVALID_REQUEST, message="Invalid Request"),
        ).model_dump(exclude_none=True)

    req_id = payload.get("id")
    method = payload.get("method")
    params = payload.get("params")
    is_notification = "id" not in payload

    if payload.get("jsonrpc") != "2.0" or not isinstance(method, str) or not method:
        if is_notification:
            return None
        return JsonRpcResponse(
            id=req_id if isinstance(req_id, (int, str)) or req_id is None else None,
            error=JsonRpcError(code=INVALID_REQUEST, message="Invalid Request"),
        ).model_dump(exclude_none=True)

    try:
        result = await _handle_method(db, token, method=method, params=params, settings=settings)
    except McpWriteDisabledError as exc:
        if is_notification:
            return None
        return JsonRpcResponse(
            id=req_id,
            error=JsonRpcError(code=WRITE_DISABLED, message=exc.detail),
        ).model_dump(exclude_none=True)
    except McpScopeError as exc:
        if is_notification:
            return None
        return JsonRpcResponse(
            id=req_id,
            error=JsonRpcError(
                code=FORBIDDEN_SCOPE,
                message=exc.detail,
                data={"scope": exc.required},
            ),
        ).model_dump(exclude_none=True)
    except PermissionError as exc:
        if is_notification:
            return None
        return JsonRpcResponse(
            id=req_id,
            error=JsonRpcError(
                code=FORBIDDEN_SCOPE,
                message=str(exc),
                data={"required": "MCP_WRITE_ENABLED"},
            ),
        ).model_dump(exclude_none=True)
    except ValueError as exc:
        if is_notification:
            return None
        return JsonRpcResponse(
            id=req_id,
            error=JsonRpcError(code=INVALID_PARAMS, message=str(exc)),
        ).model_dump(exclude_none=True)
    except LookupError as exc:
        if is_notification:
            return None
        # Unknown tool or missing resource — return as tool error for tools/call,
        # otherwise method/params error.
        if method == "tools/call":
            return JsonRpcResponse(
                id=req_id,
                result=_tool_error(str(exc)),
            ).model_dump(exclude_none=True)
        return JsonRpcResponse(
            id=req_id,
            error=JsonRpcError(code=METHOD_NOT_FOUND, message=str(exc)),
        ).model_dump(exclude_none=True)
    except Exception as exc:  # noqa: BLE001 — map unexpected errors to JSON-RPC
        # Log server-side only — never leak exception details to MCP clients.
        logger.exception("MCP internal error for method=%s: %s", method, exc)
        if is_notification:
            return None
        return JsonRpcResponse(
            id=req_id,
            error=JsonRpcError(code=INTERNAL_ERROR, message="Internal error"),
        ).model_dump(exclude_none=True)

    if is_notification:
        return None
    return JsonRpcResponse(id=req_id, result=result).model_dump(exclude_none=True)


async def _handle_method(
    db: DbSession,
    token: Any,
    *,
    method: str,
    params: Any,
    settings: Any,
) -> Any:
    if method == "initialize":
        write_note = (
            "Write tools are enabled (MCP_WRITE_ENABLED)."
            if settings.mcp_write_enabled
            else "Write tools are disabled (MCP_WRITE_ENABLED=false)."
        )
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {
                "tools": {"listChanged": False},
            },
            "serverInfo": SERVER_INFO,
            "instructions": (
                "Cadence exposes scoped training tools over Bearer auth. "
                "Each tool requires a matching token scope. "
                f"{write_note} Coaching proposals never auto-apply."
            ),
        }

    if method == "notifications/initialized":
        return None

    if method == "ping":
        return {}

    if method == "tools/list":
        return {"tools": mcp_tools.list_tools_for_mcp(settings)}

    if method == "tools/call":
        if not isinstance(params, dict):
            raise ValueError("tools/call params must be an object")
        name = params.get("name")
        arguments = params.get("arguments")
        if not isinstance(name, str) or not name:
            raise ValueError("tools/call requires a string name")
        if arguments is not None and not isinstance(arguments, dict):
            raise ValueError("tools/call arguments must be an object")
        try:
            payload = await mcp_tools.call_tool(
                db,
                token,
                name=name,
                arguments=arguments,
                settings=settings,
            )
        except McpWriteDisabledError:
            raise
        except McpScopeError:
            raise
        except LookupError:
            raise
        except ValueError:
            raise
        return _tool_content(payload)

    raise LookupError(f"Method not found: {method}")
