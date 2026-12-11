"""Turn plain Python functions into Claude Agent SDK tools.

The schema comes from each function's type hints, and the description from its
docstring (including the "Args:" section), so tools stay ordinary functions you
can call and test directly.
"""

import inspect
from collections.abc import Callable

from claude_agent_sdk import McpSdkServerConfig, SdkMcpTool, create_sdk_mcp_server, tool
from pydantic import create_model


def _schema(fn: Callable) -> dict:
    fields = {}
    for name, p in inspect.signature(fn).parameters.items():
        default = ... if p.default is inspect.Parameter.empty else p.default
        fields[name] = (p.annotation, default)
    schema = create_model(fn.__name__, **fields).model_json_schema()
    schema.pop("title", None)
    for prop in schema.get("properties", {}).values():
        prop.pop("title", None)
    return schema


def to_sdk_tool(fn: Callable[..., str]) -> SdkMcpTool:
    @tool(fn.__name__, inspect.getdoc(fn) or fn.__name__, _schema(fn))
    async def handler(args: dict) -> dict:
        try:
            text, is_error = fn(**args), False
        except Exception as e:  # tell Claude what went wrong so it can recover
            text, is_error = f"Error: {e}", True
        return {"content": [{"type": "text", "text": str(text)}], "is_error": is_error}

    return handler


def make_server(name: str, fns: list[Callable[..., str]]) -> McpSdkServerConfig:
    """An in-process MCP server holding one domain's tools."""
    return create_sdk_mcp_server(name, tools=[to_sdk_tool(f) for f in fns])


def tool_names(server_name: str, fns: list[Callable]) -> list[str]:
    """The names Claude Code uses for these tools, for allowed_tools."""
    return [f"mcp__{server_name}__{f.__name__}" for f in fns]
