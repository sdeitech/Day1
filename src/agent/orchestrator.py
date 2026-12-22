"""The booking agent's reasoning/acting loop (one call = one user turn).

    user message
      -> input guardrails
      -> loop: Claude decides (think / call tools / answer)
               tools run through the validated, guarded executor
               results go back to Claude, which re-plans
      -> reply verification (no unverified booking references)
      -> reply + full step trace for the UI

Human-in-the-loop: bookings are two-phase (prepare -> user confirms in a later
turn -> confirm_booking), enforced in code by the confirmation guardrail.
"""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from typing import Any

from django.utils import timezone

from guardrails.input_guard import check_user_input
from guardrails.verification import REFERENCE_RE, find_unverified_references
from tools.base import ToolContext
from tools.registry import ToolRegistry
from utils.errors import GuardrailViolation, LLMServiceError

from .config import AgentConfig
from .llm_client import LLMClient
from .prompts import SYSTEM_PROMPT, runtime_context
from .state import ConversationState

logger = logging.getLogger(__name__)

REFUSAL_REPLY = ("I'm sorry, I can't help with that. I can book clinic appointments, florist "
                 "orders and flower workshops - what would you like to do?")


@dataclass
class TurnResult:
    reply: str
    steps: list[dict] = field(default_factory=list)
    stop_reason: str | None = None
    error: dict | None = None
    usage: dict = field(default_factory=lambda: {"input_tokens": 0, "output_tokens": 0,
                                                 "cache_read_input_tokens": 0, "model_calls": 0})


def _block_to_dict(block: Any) -> dict:
    if isinstance(block, dict):
        return block
    return block.model_dump(mode="json", by_alias=True, exclude_none=True)


def _tool_result_text(content: dict) -> str:
    import json
    return json.dumps(content, ensure_ascii=False, default=str)


class BookingAgent:
    def __init__(self, llm: LLMClient, registry: ToolRegistry, config: AgentConfig):
        self.llm = llm
        self.registry = registry
        self.config = config

    # ---- public ------------------------------------------------------------------------
    def run_turn(self, state: ConversationState, user_text: str) -> TurnResult:
        result = TurnResult(reply="")
        try:
            if state.turn >= self.config.max_turns_per_session:
                raise GuardrailViolation("This conversation has reached its length limit. "
                                         "Please start a new chat.")
            checked = check_user_input(user_text, max_chars=self.config.max_input_chars)
        except GuardrailViolation as exc:
            result.reply = exc.message
            result.steps.append({"type": "guardrail", "name": "input", "detail": exc.message})
            result.error = {"code": exc.code, "message": exc.message, "retryable": False}
            return result
        for flag in checked.flags:
            logger.warning("session %s: input flagged %s", state.session_id, flag)
            result.steps.append({"type": "guardrail", "name": "input_flag", "detail": flag})

        state.turn += 1
        state.messages.append({"role": "user", "content": checked.text})
        ctx = ToolContext(state=state, max_pending_bookings=self.config.max_pending_bookings)

        try:
            self._loop(state, ctx, result)
        except LLMServiceError as exc:
            logger.error("session %s: LLM failure: %s", state.session_id, exc.message)
            result.reply = exc.user_message
            result.error = {"code": exc.code, "message": exc.user_message,
                            "retryable": exc.retryable}
        except Exception:  # last-resort guard: never leave the user without an answer
            logger.exception("session %s: unexpected agent failure", state.session_id)
            result.reply = ("Sorry, something went wrong on my side. Nothing new was booked "
                            "in this step. Please try again.")
            result.error = {"code": "llm_unavailable", "message": result.reply,
                            "retryable": True}
        result.steps.extend({"type": "guardrail", "name": e.pop("type"), "detail": e}
                            for e in ctx.events)
        self._verify_reply(state, result)
        return result

    # ---- internals -----------------------------------------------------------------------
    def _system_blocks(self) -> list[dict]:
        return [
            {"type": "text", "text": SYSTEM_PROMPT, "cache_control": {"type": "ephemeral"}},
            {"type": "text", "text": runtime_context(timezone.localtime())},
        ]

    def _loop(self, state: ConversationState, ctx: ToolContext, result: TurnResult) -> None:
        tools = self.registry.api_tools(strict=self.config.strict_tools)
        system = self._system_blocks()
        tool_calls = 0

        for _ in range(self.config.max_iterations):
            response = self.llm.create_message(system=system, tools=tools,
                                               messages=state.messages)
            self._add_usage(result, response)
            blocks = [_block_to_dict(b) for b in response.content]
            stop = response.stop_reason
            result.stop_reason = stop

            if stop == "refusal":
                # Do not keep a possibly partial turn; the history still ends with the
                # user message, which the next user message merges with.
                category = getattr(getattr(response, "stop_details", None), "category", None)
                result.steps.append({"type": "guardrail", "name": "model_refusal",
                                     "detail": {"category": category}})
                result.reply = REFUSAL_REPLY
                return

            tool_uses = [b for b in blocks if b.get("type") == "tool_use"]
            if stop == "max_tokens" and tool_uses:
                # Tool input may be truncated: never execute it.
                result.steps.append({"type": "guardrail", "name": "truncated_tool_call",
                                     "detail": "max_tokens reached mid tool call"})
                result.reply = ("Sorry, I lost my train of thought there. Could you repeat "
                                "your last message?")
                return

            state.messages.append({"role": "assistant", "content": blocks})
            for b in blocks:
                if b.get("type") == "thinking" and b.get("thinking"):
                    result.steps.append({"type": "thinking", "text": b["thinking"]})
                elif b.get("type") == "text" and tool_uses and b.get("text", "").strip():
                    result.steps.append({"type": "note", "text": b["text"]})

            if stop == "pause_turn":
                continue
            if stop != "tool_use" or not tool_uses:
                result.reply = "\n\n".join(b["text"] for b in blocks
                                           if b.get("type") == "text" and b.get("text")).strip()
                if not result.reply:
                    result.reply = "Sorry, could you rephrase that?"
                return

            tool_results = []
            for tu in tool_uses:
                tool_calls += 1
                started = time.monotonic()
                if tool_calls > self.config.max_tool_calls:
                    outcome_content = {"ok": False, "error": {
                        "type": "guardrail_violation", "retryable": False,
                        "message": "Tool-call budget for this message is used up. Summarise "
                                   "what you found and ask the user how to proceed."}}
                    is_error = True
                else:
                    outcome = self.registry.execute(tu["name"], tu.get("input"), ctx)
                    outcome_content, is_error = outcome.content, outcome.is_error
                result.steps.append({
                    "type": "tool_call", "name": tu["name"], "input": tu.get("input"),
                    "output": outcome_content, "is_error": is_error,
                    "duration_ms": round((time.monotonic() - started) * 1000),
                })
                tool_results.append({"type": "tool_result", "tool_use_id": tu["id"],
                                     "content": _tool_result_text(outcome_content),
                                     "is_error": is_error})
            # all results for one assistant turn go back in a single user message
            state.messages.append({"role": "user", "content": tool_results})

        result.steps.append({"type": "guardrail", "name": "iteration_limit",
                             "detail": f"stopped after {self.config.max_iterations} model calls"})
        result.reply = ("This is taking more steps than expected, so I've paused. Nothing "
                        "further was booked. Could you tell me how you'd like to proceed?")

    def _verify_reply(self, state: ConversationState, result: TurnResult) -> None:
        """Block hallucinated booking references in the final reply."""
        if not result.reply:
            return
        known = state.known_references()
        for step in result.steps:  # references the agent legitimately looked up this turn
            if step.get("type") == "tool_call" and not step.get("is_error"):
                known.update(REFERENCE_RE.findall(_tool_result_text(step.get("output") or {})))
        unknown = find_unverified_references(result.reply, known)
        if unknown:
            logger.error("session %s: reply cited unverified references %s",
                         state.session_id, unknown)
            result.steps.append({"type": "guardrail", "name": "unverified_reference",
                                 "detail": {"references": unknown}})
            result.reply += ("\n\nNote: I could not verify the reference(s) "
                             f"{', '.join(unknown)} in our booking system, so please don't rely "
                             "on them. Only references confirmed by the system are valid.")

    @staticmethod
    def _add_usage(result: TurnResult, response: Any) -> None:
        usage = getattr(response, "usage", None)
        result.usage["model_calls"] += 1
        for key in ("input_tokens", "output_tokens", "cache_read_input_tokens"):
            result.usage[key] += int(getattr(usage, key, 0) or 0)
