"""The agent loop: Claude decides, tools act, results flow back until the task is done.

A manual loop (rather than the SDK's beta tool runner) is used because the app needs to stop
before sensitive calls and wait for the human's approval, and to run independent calls in parallel.
"""

from __future__ import annotations

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any, Callable

from .config import Settings
from .prompts import SYSTEM_PROMPT, memory_block
from .services import Services
from .tools import TOOLS, ToolExecutor, ToolOutcome
from .tools.executor import Approver

log = logging.getLogger(__name__)

FALLBACK_BETA = "server-side-fallback-2026-07-01"


@dataclass
class AgentEvents:
    """Hooks a UI can implement to show the agent's work as it happens."""

    on_thinking: Callable[[str], None] = lambda text: None
    on_text: Callable[[str], None] = lambda text: None
    on_tool_call: Callable[[str, dict], None] = lambda name, args: None
    on_tool_result: Callable[[str, ToolOutcome], None] = lambda name, outcome: None


@dataclass
class ToolCallRecord:
    name: str
    arguments: dict[str, Any]
    is_error: bool
    attempts: int
    approved: bool | None
    result: str


@dataclass
class TurnResult:
    text: str
    stop_reason: str
    iterations: int
    tool_calls: list[ToolCallRecord] = field(default_factory=list)
    usage: dict[str, int] = field(default_factory=dict)


def _block_type(block: Any) -> str | None:
    return block.get("type") if isinstance(block, dict) else getattr(block, "type", None)


def _attr(block: Any, name: str, default: Any = None) -> Any:
    return block.get(name, default) if isinstance(block, dict) else getattr(block, name, default)


class ClinicFlowerAgent:
    def __init__(self, settings: Settings, services: Services, approver: Approver,
                 client: Any | None = None, events: AgentEvents | None = None):
        self.settings = settings
        self.services = services
        self.events = events or AgentEvents()
        self.client = client or self._default_client()
        self.executor = ToolExecutor(services, settings.user_id, approver,
                                     max_retries=settings.tool_max_retries,
                                     retry_base_delay=settings.tool_retry_base_delay)
        self.tools = [t.to_api() for t in TOOLS]  # fixed order -> stable prompt-cache prefix
        self.messages: list[dict[str, Any]] = []  # short-term memory: the whole conversation
        # Long-term memory is snapshotted once per session so the system prompt stays cacheable.
        self.system = [
            {"type": "text", "text": SYSTEM_PROMPT, "cache_control": {"type": "ephemeral"}},
            {"type": "text", "text": memory_block(services.common.get_user_preferences(settings.user_id))},
        ]
        self.total_usage: dict[str, int] = {}

    @staticmethod
    def _default_client() -> Any:
        import anthropic  # imported lazily so the mock layer and tests work without the SDK

        # The SDK already retries 429 / 5xx / connection errors with backoff.
        return anthropic.Anthropic(max_retries=4)

    # ------------------------------------------------------------------ model call
    def _create(self) -> Any:
        params: dict[str, Any] = {
            "model": self.settings.model,
            "max_tokens": self.settings.max_tokens,
            "system": self.system,
            "tools": self.tools,
            "messages": self.messages,
            "output_config": {"effort": self.settings.effort},
            "cache_control": {"type": "ephemeral"},  # also cache the growing conversation prefix
        }
        if self.settings.show_thinking:
            params["thinking"] = {"type": "adaptive", "display": "summarized"}
        if self.settings.enable_fallbacks:
            # If a safety classifier declines, the API re-runs the request on a fallback model.
            return self.client.beta.messages.create(betas=[FALLBACK_BETA], fallbacks="default", **params)
        return self.client.messages.create(**params)

    def _track_usage(self, response: Any, turn_usage: dict[str, int]) -> None:
        usage = getattr(response, "usage", None)
        if usage is None:
            return
        for key in ("input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"):
            value = getattr(usage, key, None) or 0
            turn_usage[key] = turn_usage.get(key, 0) + value
            self.total_usage[key] = self.total_usage.get(key, 0) + value

    # ------------------------------------------------------------------ tools
    def _run_tools(self, tool_uses: list[Any], records: list[ToolCallRecord]) -> list[dict[str, Any]]:
        """Run every tool_use from one assistant turn and return all results for a single user message."""
        for block in tool_uses:
            self.events.on_tool_call(_attr(block, "name"), _attr(block, "input") or {})

        outcomes: dict[str, ToolOutcome] = {}
        auto = [b for b in tool_uses if not self.executor.needs_approval(_attr(b, "name"))]
        gated = [b for b in tool_uses if self.executor.needs_approval(_attr(b, "name"))]

        # Independent read-only / low-risk calls run concurrently.
        if auto:
            with ThreadPoolExecutor(max_workers=max(1, self.settings.tool_parallelism)) as pool:
                futures = {_attr(b, "id"): pool.submit(self.executor.run, _attr(b, "name"), _attr(b, "input"))
                           for b in auto}
                outcomes.update({tid: f.result() for tid, f in futures.items()})
        # Sensitive calls run one at a time, each behind its own approval prompt.
        for b in gated:
            outcomes[_attr(b, "id")] = self.executor.run(_attr(b, "name"), _attr(b, "input"))

        results = []
        for b in tool_uses:  # keep the model's order
            outcome = outcomes[_attr(b, "id")]
            self.events.on_tool_result(_attr(b, "name"), outcome)
            records.append(ToolCallRecord(_attr(b, "name"), _attr(b, "input") or {}, outcome.is_error,
                                          outcome.attempts, outcome.approved, outcome.content))
            result = {"type": "tool_result", "tool_use_id": _attr(b, "id"), "content": outcome.content}
            if outcome.is_error:
                result["is_error"] = True
            results.append(result)
        return results

    # ------------------------------------------------------------------ main loop
    def chat(self, user_text: str) -> TurnResult:
        turn_start = len(self.messages)
        self.messages.append({"role": "user", "content": user_text})
        records: list[ToolCallRecord] = []
        turn_usage: dict[str, int] = {}
        texts: list[str] = []

        for iteration in range(1, self.settings.max_iterations + 1):
            try:
                response = self._create()
            except Exception:
                # API error after the SDK's own retries: undo this turn so history stays valid
                # (no dangling tool calls). Actions already taken remain in the backing services.
                del self.messages[turn_start:]
                raise
            self._track_usage(response, turn_usage)
            stop = getattr(response, "stop_reason", None)

            if stop == "refusal":
                # Roll back this whole turn (it may hold tool calls) so the conversation stays valid.
                del self.messages[turn_start:]
                details = getattr(response, "stop_details", None)
                log.info("Request declined: %s", getattr(details, "category", None))
                text = "Sorry, I can't help with that request. Is there something else I can do?"
                return TurnResult(text, "refusal", iteration, records, turn_usage)

            # Append the full content (thinking, text, tool_use, fallback blocks) unchanged.
            self.messages.append({"role": "assistant", "content": response.content})

            tool_uses = []
            for block in response.content:
                kind = _block_type(block)
                if kind == "thinking" and _attr(block, "thinking"):
                    self.events.on_thinking(_attr(block, "thinking"))
                elif kind == "text" and _attr(block, "text"):
                    texts.append(_attr(block, "text"))
                    self.events.on_text(_attr(block, "text"))
                elif kind == "tool_use":
                    tool_uses.append(block)

            if stop == "tool_use" and tool_uses:
                self.messages.append({"role": "user", "content": self._run_tools(tool_uses, records)})
                continue
            if stop == "pause_turn":
                continue
            if stop == "max_tokens":
                if tool_uses:  # a truncated tool call can't be run; tell the model and let it retry
                    self.messages.append({"role": "user", "content": [
                        {"type": "tool_result", "tool_use_id": _attr(b, "id"), "is_error": True,
                         "content": json.dumps({"error": {"code": "truncated",
                                                          "message": "Output limit hit before this call finished. "
                                                                     "Retry with a shorter response."}})}
                        for b in tool_uses]})
                    continue
                texts.append("(My reply was cut short. Ask me to continue.)")
            final = texts[-1] if texts else ""
            return TurnResult(final, stop or "end_turn", iteration, records, turn_usage)

        note = (f"I stopped after {self.settings.max_iterations} steps without finishing. "
                "Tell me how you'd like to continue.")
        return TurnResult(note, "max_iterations", self.settings.max_iterations, records, turn_usage)

    # ------------------------------------------------------------------ utilities
    def reset(self) -> None:
        self.messages.clear()

    def export_transcript(self) -> list[dict[str, Any]]:
        def dump(content: Any) -> Any:
            if isinstance(content, list):
                return [dump(c) for c in content]
            if hasattr(content, "model_dump"):
                return content.model_dump(exclude_none=True)
            return content

        return [{"role": m["role"], "content": dump(m["content"])} for m in self.messages]
