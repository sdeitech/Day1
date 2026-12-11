"""Shared test helpers: a scripted fake Claude client and response builders."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import anthropic
import httpx2


def text(t: str, stop: str = "end_turn") -> SimpleNamespace:
    return SimpleNamespace(stop_reason=stop, usage=None, content=[SimpleNamespace(type="text", text=t)])


def tool(name: str, tool_input: dict[str, Any], tool_id: str = "tu_1") -> SimpleNamespace:
    return SimpleNamespace(stop_reason="tool_use", usage=None,
                           content=[SimpleNamespace(type="tool_use", id=tool_id, name=name, input=tool_input)])


class FakeClient:
    """Returns scripted responses in order. An Exception in the script is raised instead."""

    def __init__(self, responses: list[Any]) -> None:
        self.responses = list(responses)
        self.requests: list[dict[str, Any]] = []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kwargs: Any) -> Any:
        self.requests.append({**kwargs, "messages": list(kwargs["messages"])})
        if not self.responses:
            raise AssertionError("The model was called but no response was scripted")
        nxt = self.responses.pop(0)
        if isinstance(nxt, BaseException):
            raise nxt
        return nxt


_REQUEST = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")


def api_error(cls: type[anthropic.APIStatusError], status: int) -> anthropic.APIStatusError:
    return cls(f"HTTP {status}", response=httpx2.Response(status, request=_REQUEST), body=None)


def connection_error() -> anthropic.APIConnectionError:
    return anthropic.APIConnectionError(request=_REQUEST)
