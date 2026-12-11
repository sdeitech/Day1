"""Deterministic stand-ins for the AI providers so the real backend logic can be tested end to end."""
from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from typing import Any

from app.ai.providers.base import LLMResponse, ToolCall


def call(name: str, **args) -> ToolCall:
    return ToolCall(id=f"call_{uuid.uuid4().hex[:8]}", name=name, arguments=json.dumps(args))


def last_tool_result(messages: list[dict[str, Any]]) -> dict | None:
    for m in reversed(messages):
        if m["role"] == "tool":
            return json.loads(m["content"])
        if m["role"] == "user":
            return None
    return None


def last_user(messages: list[dict[str, Any]]) -> str:
    return next(m["content"] for m in reversed(messages) if m["role"] == "user")


class ScriptedLLM:
    """Calls `policy(messages)` for each completion; the policy plays the role of the model."""

    def __init__(self, policy: Callable[[list[dict[str, Any]]], LLMResponse]):
        self.policy = policy
        self.calls: list[list[dict[str, Any]]] = []

    async def complete(self, messages, tools):
        self.calls.append(messages)
        return self.policy(messages)


class FailingLLM:
    async def complete(self, messages, tools):  # pragma: no cover - must never be called
        raise AssertionError("LLM should not have been called")


class FakeSTT:
    def __init__(self, text: str):
        self.text = text

    async def transcribe(self, audio: bytes, filename: str, content_type: str) -> str:
        return self.text


class FakeTTS:
    audio_format = "mp3"

    async def synthesize(self, text: str) -> bytes:
        return f"AUDIO[{text}]".encode()
