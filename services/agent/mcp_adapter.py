"""Thin replaceable adapter for mounting FastAPI MCP tools with explicit auth."""
from __future__ import annotations

from typing import Any, Callable


def mount_mcp(app: Any, auth: Callable[[str], dict[str, Any] | None], tools: dict[str, Callable[..., Any]]) -> None:
    """Attaches MCP-compatible metadata/adapter hook without leaking FastAPI Depends assumptions.

    When running with FastAPI 0.170+ / FastMCP 4.2+, swap this single function to call
    `app.mcp(auth=auth)`.
    """
    app.state.mcp_auth = auth
    app.state.mcp_tools = tools
