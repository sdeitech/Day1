"""Generic tool definition, registry, and a validating/timeout/retry
dispatcher — the Tool Registry + Tool Execution layers.

Each domain module supplies its own list of `ToolDefinition`s. The
agent core never contains domain-specific logic — it only calls
`execute_tool`/`execute_tool_definition`. The LLM-facing JSON schema
itself is not built from `input_schema` here; it is auto-derived by
the Agents SDK from each handler's Python type hints and docstring
(see `core/agent.py`). `input_schema`/`required_args` remain the
single source of truth this module uses for its own pre-execution
validation, independent of whatever schema a given agent framework
infers.
"""

from __future__ import annotations

import concurrent.futures
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal

from ..validation import ValidationError

SideEffect = Literal["read", "write", "irreversible"]

# Shared across all tool calls in this process. Mock domain handlers in
# this project are synchronous and effectively instant, so this exists
# to make the timeout/retry mechanism itself real and testable (see
# tests/test_tool_registry.py's flaky-handler test), not merely
# decorative metadata — a real I/O-bound handler (e.g. a live external
# API call, see `integrations/calendly.py`) would rely on this same
# path for its timeout enforcement.
_EXECUTOR = concurrent.futures.ThreadPoolExecutor(max_workers=8, thread_name_prefix="tool-exec")


class TransientToolError(RuntimeError):
    """A tool handler raises this to ask the dispatcher to retry the call
    (e.g. a flaky external API). Raising any other exception type is
    treated as a non-retryable failure, returned to the caller as a
    structured error, not retried.
    """


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    input_schema: dict
    handler: Callable[..., Any]
    output_schema: dict = field(default_factory=lambda: {"type": "object"})
    permissions: tuple[str, ...] = ()
    requires_approval: bool = False
    timeout_seconds: float = 10.0
    max_retries: int = 0
    side_effect: SideEffect = "read"

    @property
    def required_args(self) -> tuple[str, ...]:
        return tuple(self.input_schema.get("required", []))


def execute_tool_definition(tool_def: ToolDefinition, tool_input: dict) -> dict:
    """Validate and execute one tool call, always returning a structured
    result: never raises, never hangs past `timeout_seconds`, retries up
    to `max_retries` times only on `TransientToolError`.
    """
    missing = [arg for arg in tool_def.required_args if not tool_input.get(arg)]
    if missing:
        return {"status": "error", "error": f"Missing required argument(s): {', '.join(missing)}"}

    attempts = tool_def.max_retries + 1
    for attempt in range(1, attempts + 1):
        future = _EXECUTOR.submit(tool_def.handler, **tool_input)
        try:
            result = future.result(timeout=tool_def.timeout_seconds)
        except concurrent.futures.TimeoutError:
            future.cancel()
            return {
                "status": "error",
                "error": f"Tool {tool_def.name} timed out after {tool_def.timeout_seconds}s",
            }
        except ValidationError as exc:
            return {"status": "error", "error": str(exc)}
        except TransientToolError as exc:
            if attempt < attempts:
                continue
            return {
                "status": "error",
                "error": f"Tool {tool_def.name} failed after {attempts} attempt(s): {exc}",
            }
        except TypeError as exc:
            return {"status": "error", "error": f"Invalid arguments for {tool_def.name}: {exc}"}
        except Exception as exc:  # noqa: BLE001 - tool execution boundary, must never crash the agent loop
            return {"status": "error", "error": f"Tool execution failed: {exc}"}

        if isinstance(result, list):
            return {"status": "ok", "results": result}
        if isinstance(result, dict):
            return result
        return {"status": "ok", "result": result}

    # Unreachable (loop always returns or continues to the final attempt,
    # which always returns), kept only to satisfy static analysis.
    return {"status": "error", "error": f"Tool {tool_def.name} failed with no attempts executed"}


def execute_tool(tool_defs: dict[str, ToolDefinition], tool_name: str, tool_input: dict) -> dict:
    """Validate and execute a tool call by name, always returning a structured result."""
    tool_def = tool_defs.get(tool_name)
    if tool_def is None:
        return {"status": "error", "error": f"Unknown tool: {tool_name}"}
    return execute_tool_definition(tool_def, tool_input)
