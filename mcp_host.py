"""The MCP host side: start the MCP servers listed in mcp_servers.json and talk to them.

For each server we:
  1. start it as a subprocess (stdio transport),
  2. do the MCP handshake, which gives us the server's name and instructions,
  3. discover its tools (list_tools) and later call them (call_tool),
  4. read its resources (read_resource) for the UI.

The MCP SDK is async, but Streamlit and our agent loop are plain sync code. So each
connection runs on its own background event loop and this class offers sync methods.
"""
import asyncio
import json
import sys
import threading
from concurrent.futures import Future
from pathlib import Path

from mcp import Client, StdioServerParameters

ROOT = Path(__file__).resolve().parent
CONFIG_FILE = ROOT / "mcp_servers.json"


def load_server_config() -> dict:
    return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))["mcpServers"]


def _without_titles(schema):
    """Drop the auto-generated "title" fields from a JSON schema: the LLM doesn't need them (saves tokens)."""
    if isinstance(schema, dict):
        # a string "title" is a label; a dict "title" would be a real parameter named title, so keep it
        return {k: _without_titles(v) for k, v in schema.items() if not (k == "title" and isinstance(v, str))}
    if isinstance(schema, list):
        return [_without_titles(v) for v in schema]
    return schema


def _inline_refs(schema, defs: dict):
    """Replace {"$ref": "#/$defs/X"} by X itself: not every LLM API follows references."""
    if isinstance(schema, dict):
        if "$ref" in schema:
            return _inline_refs(defs[schema["$ref"].split("/")[-1]], defs)
        return {k: _inline_refs(v, defs) for k, v in schema.items() if k != "$defs"}
    if isinstance(schema, list):
        return [_inline_refs(v, defs) for v in schema]
    return schema


def _for_llm(schema: dict, hide_args: set[str]) -> dict:
    """A tool's input schema as the LLM should see it: compact, and without the arguments we fill in ourselves."""
    schema = _without_titles(_inline_refs(schema, schema.get("$defs", {})))
    return {**schema,
            "properties": {k: v for k, v in schema.get("properties", {}).items() if k not in hide_args},
            "required": [k for k in schema.get("required", []) if k not in hide_args]}


class MCPConnection:
    """A live connection to one MCP server."""

    def __init__(self, key: str, config: dict, timeout: float = 60):
        self.key = key
        self.ui = config.get("ui", {})
        self.timeout = timeout
        command = config["command"]
        if command in ("python", "python3"):
            command = sys.executable  # run servers with this app's Python (the venv)
        self._params = StdioServerParameters(command=command, args=config.get("args", []), cwd=str(ROOT))

        # Background event loop that owns the connection.
        self._loop = asyncio.new_event_loop()
        threading.Thread(target=self._loop.run_forever, daemon=True, name=f"mcp-{key}").start()
        self._connected: Future = Future()
        asyncio.run_coroutine_threadsafe(self._keep_connection_open(), self._loop)
        self.client: Client = self._connected.result(timeout=timeout)

        # Handshake info + tool discovery.
        self.name = self.client.server_info.name if self.client.server_info else key
        self.instructions = self.client.instructions or ""
        self.tools = self._run(self.client.list_tools()).tools

    async def _keep_connection_open(self) -> None:
        self._stop = asyncio.Event()
        try:
            async with Client(self._params) as client:
                self._connected.set_result(client)
                await self._stop.wait()  # stay connected until close()
        except Exception as exc:
            if not self._connected.done():
                self._connected.set_exception(exc)

    def _run(self, coroutine):
        """Run an async MCP call on the connection's loop and wait for the result."""
        return asyncio.run_coroutine_threadsafe(coroutine, self._loop).result(timeout=self.timeout)

    # ---- what the agent and UI use -------------------------------------------------------
    def tool_schemas(self, hide_args: set[str] = frozenset()) -> list[dict]:
        """MCP tool definitions converted to the LLM's function-calling format."""
        return [
            {"type": "function",
             "function": {"name": t.name, "description": t.description or "",
                          "parameters": _for_llm(t.input_schema, hide_args)}}
            for t in self.tools
        ]

    def call_tool(self, name: str, arguments: dict) -> object:
        """Call a tool on the server. Errors come back as {"error": "..."} for the LLM to read."""
        result = self._run(self.client.call_tool(name, arguments))
        text = "\n".join(c.text for c in result.content if c.type == "text")
        if result.is_error:
            return {"error": text}
        if result.structured_content is not None:
            return result.structured_content
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            return text

    def read_resource(self, uri: str) -> str:
        result = self._run(self.client.read_resource(uri))
        return "".join(getattr(c, "text", "") for c in result.contents)

    def resource_uris(self) -> list[str]:
        return [str(r.uri) for r in self._run(self.client.list_resources()).resources]

    def close(self) -> None:
        self._loop.call_soon_threadsafe(self._stop.set)
