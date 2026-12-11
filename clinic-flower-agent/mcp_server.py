"""Expose the same tools as an MCP server (stdio), so Claude Desktop, Claude Code or any MCP client
can use the clinic and Flourish tools directly.

    python mcp_server.py

Register in an MCP client config, e.g.:
    {"mcpServers": {"clinic-flourish": {"command": "python", "args": ["/abs/path/to/mcp_server.py"]}}}

Human approval: the MCP host (Claude Desktop / Claude Code) asks the user before each tool call
according to its own permission settings. Tools marked requires_approval are annotated as
destructive so hosts that honour annotations always ask; set MCP_REQUIRE_CONFIRM_ARG=1 to also
require an explicit `confirmed: true` argument on them as a second guard.
"""

from __future__ import annotations

import asyncio
import json
import os

import mcp.types as types
from mcp.server import Server
from mcp.server.stdio import stdio_server

from agent.config import get_settings
from agent.services import build_services
from agent.tools import TOOLS, TOOLS_BY_NAME, ApprovalDecision, ToolExecutor

REQUIRE_CONFIRM_ARG = os.getenv("MCP_REQUIRE_CONFIRM_ARG", "0") == "1"

settings = get_settings()
services = build_services(settings)


def _executor(confirmed: bool | None) -> ToolExecutor:
    def approver(request) -> ApprovalDecision:
        # The MCP host already asked the user before sending this call (see module docstring).
        if REQUIRE_CONFIRM_ARG and confirmed is not True:
            return ApprovalDecision(False, note="Show the user this action, then call again with "
                                                "confirmed=true if they approve: " + request.summary)
        return ApprovalDecision(True)

    return ToolExecutor(services, settings.user_id, approver, max_retries=settings.tool_max_retries,
                        retry_base_delay=settings.tool_retry_base_delay)


def _schema(spec) -> dict:
    schema = json.loads(json.dumps(spec.input_schema))
    if REQUIRE_CONFIRM_ARG and spec.requires_approval:
        schema["properties"]["confirmed"] = {"type": "boolean",
                                             "description": "true only after the user approved this exact action"}
    return schema


WRITES_STATE = {"add_to_cart", "remove_from_cart", "save_user_preferences"}


def tool_list() -> list[types.Tool]:
    return [
        types.Tool(
            name=spec.name,
            description=spec.description,
            input_schema=_schema(spec),
            annotations=types.ToolAnnotations(
                read_only_hint=not spec.requires_approval and spec.name not in WRITES_STATE,
                destructive_hint=spec.requires_approval,
            ),
        )
        for spec in TOOLS
    ]


async def call(name: str, arguments: dict | None) -> types.CallToolResult:
    args = dict(arguments or {})
    spec = TOOLS_BY_NAME.get(name)
    confirmed = args.pop("confirmed", None) if spec is not None and spec.requires_approval else None
    outcome = await asyncio.to_thread(_executor(confirmed).run, name, args)
    return types.CallToolResult(content=[types.TextContent(type="text", text=outcome.content)],
                                is_error=outcome.is_error)


async def on_list_tools(ctx, params) -> types.ListToolsResult:
    return types.ListToolsResult(tools=tool_list())


async def on_call_tool(ctx, params: types.CallToolRequestParams) -> types.CallToolResult:
    return await call(params.name, params.arguments)


server = Server("clinic-flourish", version="1.0.0", on_list_tools=on_list_tools, on_call_tool=on_call_tool)


async def main() -> None:
    async with stdio_server() as (read_stream, write_stream):
        await server.run(read_stream, write_stream, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(main())
