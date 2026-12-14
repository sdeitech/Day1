"""Groq backend for intent extraction (OpenAI-compatible chat completions).

This is the alternative to the Anthropic backend in :mod:`app.agent.llm`. It is
used when a GROQ_API_KEY is configured. Like the Claude path it only ever
returns structured slots - it never writes a reply and never approves a
booking. Any failure raises :class:`LLMUnavailable` so the caller falls back to
the offline keyword parser.

The API key is read from the environment only; it is never logged, never stored
and never sent to the browser.
"""
from __future__ import annotations

import json
import logging
from typing import Any, Optional

import httpx

from app.agent.offline_parser import ParseResult
from app.config import get_settings

logger = logging.getLogger(__name__)


class GroqUnavailable(RuntimeError):
    """Raised whenever Groq cannot be used; the caller must fall back."""


def groq_available() -> bool:
    return bool(get_settings().groq_api_key)


def _openai_tool(intent_tool: dict[str, Any]) -> dict[str, Any]:
    """Translate the shared tool schema into OpenAI/Groq function format."""
    schema = json.loads(json.dumps(intent_tool["input_schema"]))

    def _simplify(node: Any) -> Any:
        """Groq's validator dislikes union types like ["string", "null"]."""
        if isinstance(node, dict):
            if isinstance(node.get("type"), list):
                node["type"] = next((t for t in node["type"] if t != "null"), "string")
            if isinstance(node.get("enum"), list):
                node["enum"] = [v for v in node["enum"] if v is not None]
                if not node["enum"]:
                    node.pop("enum")
            return {k: _simplify(v) for k, v in node.items()}
        if isinstance(node, list):
            return [_simplify(v) for v in node]
        return node

    schema = _simplify(schema)
    schema.pop("required", None)  # the model may legitimately omit empty slots
    return {
        "type": "function",
        "function": {
            "name": intent_tool["name"],
            "description": intent_tool["description"],
            "parameters": schema,
        },
    }


def parse_with_groq(
    message: str,
    *,
    system_prompt: str,
    intent_tool: dict[str, Any],
    to_parse_result,
    today_iso: str,
    history: Optional[list[dict[str, str]]] = None,
    pending_slot: Optional[str] = None,
    active_domain: Optional[str] = None,
) -> ParseResult:
    """Extract intent + slots with Groq. Raises GroqUnavailable on any failure."""
    settings = get_settings()
    if not settings.groq_api_key:
        raise GroqUnavailable("GROQ_API_KEY is not configured")

    context = [f"Today's date is {today_iso}."]
    if active_domain:
        context.append(f"The user is currently in the {active_domain} booking flow.")
    if pending_slot:
        context.append(
            f"The assistant just asked for '{pending_slot}'. A bare answer fills that slot."
        )

    messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt + "\n\n" + " ".join(context)}]
    for turn in (history or [])[-6:]:
        if turn.get("role") in ("user", "assistant") and turn.get("content"):
            messages.append({"role": turn["role"], "content": turn["content"]})
    messages.append({"role": "user", "content": message})

    payload = {
        "model": settings.groq_model,
        "messages": messages,
        "tools": [_openai_tool(intent_tool)],
        "tool_choice": "auto",
        "max_tokens": settings.llm_max_tokens,
        "temperature": 0,
    }

    try:
        response = httpx.post(
            f"{settings.groq_base_url.rstrip('/')}/chat/completions",
            headers={
                "Authorization": f"Bearer {settings.groq_api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=settings.llm_timeout_seconds,
        )
    except httpx.TimeoutException as exc:
        raise GroqUnavailable("Groq request timed out") from exc
    except httpx.HTTPError as exc:
        raise GroqUnavailable("Could not reach the Groq API") from exc

    if response.status_code == 401:
        raise GroqUnavailable("Groq rejected the API key")
    if response.status_code == 429:
        raise GroqUnavailable("Groq rate limit reached")
    if response.status_code >= 400:
        # The body can echo the request, so only the status code is logged.
        logger.warning("Groq API error, status=%s", response.status_code)
        raise GroqUnavailable(f"Groq API error (status {response.status_code})")

    try:
        body = response.json()
        choice = body["choices"][0]["message"]
    except (ValueError, KeyError, IndexError) as exc:
        raise GroqUnavailable("Groq returned an unreadable response") from exc

    calls = choice.get("tool_calls") or []
    raw_args: str | None = None
    for call in calls:
        function = call.get("function") or {}
        if function.get("name") == intent_tool["name"]:
            raw_args = function.get("arguments")
            break
    if raw_args is None:
        raise GroqUnavailable("Groq returned no structured intent")

    try:
        parsed = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
    except json.JSONDecodeError as exc:
        raise GroqUnavailable("Groq returned malformed tool arguments") from exc
    if not isinstance(parsed, dict):
        raise GroqUnavailable("Groq returned a non-object intent")

    result = to_parse_result(parsed)
    result.source = "groq"
    return result
