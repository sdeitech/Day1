"""A scripted stand-in for the Claude Messages API.

Each script step is either a ready response or a callable that receives the
current ``messages`` (so it can read tool results such as confirmation
tokens) and returns a response. Responses mimic the SDK's shape:
``.content``, ``.stop_reason``, ``.usage``, ``.stop_details``.
"""
from __future__ import annotations

import itertools
import json
from types import SimpleNamespace
from typing import Any, Callable

_ids = itertools.count(1)


def text(t: str) -> dict:
    return {"type": "text", "text": t}


def thinking(t: str) -> dict:
    return {"type": "thinking", "thinking": t, "signature": "sig"}


def tool(name: str, input: dict) -> dict:  # noqa: A002 - mirrors the API field
    return {"type": "tool_use", "id": f"toolu_{next(_ids):04d}", "name": name, "input": input}


def resp(*blocks: dict, stop: str | None = None, stop_details: Any = None) -> SimpleNamespace:
    if stop is None:
        stop = "tool_use" if any(b["type"] == "tool_use" for b in blocks) else "end_turn"
    return SimpleNamespace(
        content=list(blocks), stop_reason=stop, stop_details=stop_details, model="fake",
        usage=SimpleNamespace(input_tokens=100, output_tokens=20, cache_read_input_tokens=0))


def tool_results(messages: list[dict]) -> list[dict]:
    """Parsed tool results from the most recent user tool_result message."""
    last = messages[-1]
    assert last["role"] == "user" and isinstance(last["content"], list)
    return [json.loads(b["content"]) for b in last["content"] if b["type"] == "tool_result"]


def find_tool_result(messages: list[dict], key: str) -> Any:
    """Search all tool results (newest first) for a key, e.g. confirmation_token."""
    for msg in reversed(messages):
        if msg["role"] != "user" or not isinstance(msg["content"], list):
            continue
        for block in msg["content"]:
            if block.get("type") == "tool_result":
                data = json.loads(block["content"])
                if key in data:
                    return data[key]
    raise KeyError(key)


Step = SimpleNamespace | Callable[[list[dict]], SimpleNamespace] | Exception


class ScriptedLLM:
    def __init__(self, steps: list[Step] | None = None):
        self.steps: list[Step] = list(steps or [])
        self.calls: list[dict] = []

    def add(self, *steps: Step) -> "ScriptedLLM":
        self.steps.extend(steps)
        return self

    def create_message(self, *, system, tools, messages):
        # snapshot: the agent keeps appending to the same list
        self.calls.append({"system": system, "tools": tools,
                           "messages": json.loads(json.dumps(messages, default=str))})
        if not self.steps:
            raise AssertionError("ScriptedLLM ran out of scripted responses")
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        return step(messages) if callable(step) else step
