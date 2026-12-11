"""The agent loop: Claude (via the official Anthropic SDK) + clinic tools.

Design notes:
- Claude orchestrates the conversation; all decisions with consequences are made by
  deterministic code in ToolBox/ClinicService (see tools.py).
- The loop is bounded (AGENT_MAX_STEPS) and failure-safe: if a turn fails, the
  conversation is rolled back to its state before that turn, so history stays valid.
- Prompt caching: the tool list and static system prompt are cached across turns.
- Refusal fallbacks are enabled server-side (opt-out via AGENT_USE_FALLBACKS=false).
"""

from __future__ import annotations

import json
import logging
import uuid
from typing import Any, Callable

import anthropic

from .audit import AuditLog
from .config import Settings, settings as default_settings
from .prompts import session_context, static_system_prompt
from .safety import (
    UNBACKED_CLAIM_NOTE,
    RateGuard,
    has_unbacked_success_claim,
    looks_like_prompt_injection,
    sanitize_user_input,
    screen_for_emergency,
)
from .services import ClinicService
from .tools import TOOLS, ConfirmFn, SessionState, ToolBox

log = logging.getLogger(__name__)

FALLBACK_BETA = "server-side-fallback-2026-07-01"

# on_event(event) receives step-by-step activity for UIs. Every event has a "layer":
#   deterministic - guardrails and business rules (no LLM)
#   intelligence  - the model deciding what to do next
#   execution     - tools running, patient confirmations, database writes
EventFn = Callable[[dict[str, Any]], None]

_WRITE_STATUSES = {"booked", "cancelled", "rescheduled", "registered", "callback_requested"}


class AgentConfigError(RuntimeError):
    """Misconfiguration (bad API key, unknown model...). Not recoverable by retrying."""


class ClinicAgent:
    def __init__(
        self,
        service: ClinicService,
        confirm: ConfirmFn,
        *,
        client: Any | None = None,
        settings: Settings = default_settings,
        audit: AuditLog | None = None,
        session_id: str | None = None,
        on_event: EventFn | None = None,
    ) -> None:
        self.settings = settings
        self._on_event = on_event
        self.client = client if client is not None else anthropic.Anthropic(
            max_retries=3, timeout=settings.request_timeout_s
        )
        self.audit = audit or AuditLog(None)
        self.session = SessionState(session_id=session_id or uuid.uuid4().hex[:12])
        self.tools = ToolBox(service, self.session, confirm, self.audit)
        self.messages: list[dict[str, Any]] = []
        self._rate_guard = RateGuard(settings.max_messages_per_minute, settings.max_turns_per_session)
        self._writes_this_turn: set[str] = set()
        self._system = [
            # Stable across all sessions -> cached together with the tool definitions.
            {"type": "text", "text": static_system_prompt(settings), "cache_control": {"type": "ephemeral"}},
            # Fixed for this session -> later turns of the conversation still hit the cache.
            {"type": "text", "text": session_context(settings, service.now())},
        ]
        self.audit.event(self.session.session_id, "session_start", model=settings.model)

    # ------------------------------------------------------------------ public
    def respond(self, user_text: str) -> str:
        """Process one patient message and return the assistant's reply."""
        sid = self.session.session_id
        text = sanitize_user_input(user_text, self.settings.max_user_message_chars)
        if not text:
            self._guard("empty_input", "Empty message ignored; the model was not called")
            return "Sorry, I didn't catch that. How can I help with your appointment?"

        limited = self._rate_guard.check()
        if limited:
            self.audit.event(sid, "rate_limited")
            self._guard("rate_limit", "Rate guard blocked the message; the model was not called")
            return limited
        if len((user_text or "").strip()) > self.settings.max_user_message_chars:
            self._guard("input_truncated", f"Message cut to {self.settings.max_user_message_chars} characters")

        emergency_notice = screen_for_emergency(text, self.settings)
        if emergency_notice:
            self.audit.event(sid, "emergency_flag")
            self._guard("emergency", "Emergency red flag: emergency advice added to the reply")
        if looks_like_prompt_injection(text):
            self.audit.event(sid, "prompt_injection_flag")
            self._guard("prompt_injection", "Possible prompt injection flagged; tools still enforce every rule")

        self._writes_this_turn = set()
        turn_start = len(self.messages)
        self.messages.append({"role": "user", "content": text})
        try:
            reply = self._run_turn()
        except AgentConfigError:
            del self.messages[turn_start:]
            raise
        except _TurnFailed as e:
            del self.messages[turn_start:]  # roll back so the history stays valid
            reply = e.user_message
            if self._writes_this_turn:  # a change was saved before the failure: say so
                reply += " (Your change was saved. Say \"show my appointments\" to see it.)"
        if has_unbacked_success_claim(reply, self._writes_this_turn):
            self.audit.event(sid, "unbacked_claim_flag")
            self._guard("unbacked_claim", "Reply claimed a saved change that no tool made; a correction was added")
            reply = f"{reply}\n\n{UNBACKED_CLAIM_NOTE}"
        return f"{emergency_notice}\n\n{reply}" if emergency_notice else reply

    # ----------------------------------------------------------------- internal
    def _run_turn(self) -> str:
        for _ in range(self.settings.max_agent_steps):
            response = self._call_model()
            self.messages.append({"role": "assistant", "content": response.content})
            stop = response.stop_reason
            self._emit({"type": "model", "layer": "intelligence", "stop_reason": stop,
                        "tools": [b.name for b in response.content if getattr(b, "type", None) == "tool_use"]})

            if stop == "tool_use":
                self.messages.append({"role": "user", "content": self._run_tools(response.content)})
                continue
            if stop == "pause_turn":
                continue
            if stop == "refusal":
                self.audit.event(self.session.session_id, "model_refusal")
                raise _TurnFailed(
                    "I'm sorry, I can't help with that here. I can help you book, reschedule or cancel "
                    f"an appointment, or you can call the clinic at {self.settings.clinic_phone}."
                )
            text = _text_of(response.content)
            if stop == "max_tokens" and not text:
                raise _TurnFailed("Sorry, something went wrong while preparing my answer. Could you rephrase?")
            return text or "Is there anything else I can help you with?"

        self.audit.event(self.session.session_id, "step_limit_reached")
        raise _TurnFailed(
            "Sorry, I couldn't complete that request. Please try again with a simpler request, or call "
            f"the clinic at {self.settings.clinic_phone}."
        )

    def _run_tools(self, content: list[Any]) -> list[dict[str, Any]]:
        results = []
        for block in content:
            if getattr(block, "type", None) != "tool_use":
                continue
            self._emit({"type": "tool_call", "layer": "execution", "name": block.name, "input": block.input})
            output, is_error = self.tools.execute(block.name, block.input)
            data = json.loads(output)
            if not is_error and data.get("status") in _WRITE_STATUSES:
                self._writes_this_turn.add(data["status"])
            # A rejected call was stopped by a deterministic rule; a successful one was executed.
            self._emit({"type": "tool_result", "layer": "deterministic" if is_error else "execution",
                        "name": block.name, "ok": not is_error, "output": data})
            results.append({"type": "tool_result", "tool_use_id": block.id, "content": output,
                            "is_error": is_error})
        return results  # all results go back in ONE user message

    def _guard(self, check: str, detail: str) -> None:
        self._emit({"type": "guardrail", "layer": "deterministic", "check": check, "detail": detail})

    def _emit(self, event: dict[str, Any]) -> None:
        if self._on_event is None:
            return
        try:
            self._on_event(event)
        except Exception:  # a UI problem must never break a booking
            log.exception("on_event handler failed")

    def _call_model(self) -> Any:
        s = self.settings
        kwargs: dict[str, Any] = {
            "model": s.model,
            "max_tokens": s.max_tokens,
            "system": self._system,
            "tools": TOOLS,
            "messages": self.messages,
            "output_config": {"effort": s.effort},
            "cache_control": {"type": "ephemeral"},  # also cache the growing conversation
        }
        if s.use_fallbacks:
            kwargs["betas"] = [FALLBACK_BETA]
            kwargs["fallbacks"] = "default"
        try:
            response = self.client.beta.messages.create(**kwargs)
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as e:
            log.error("Claude API auth error: %s", e.__class__.__name__)
            raise AgentConfigError(
                "The Claude API key is missing or invalid. Set ANTHROPIC_API_KEY in the .env file."
            ) from None
        except anthropic.NotFoundError:
            raise AgentConfigError(f"Model '{s.model}' was not found. Check AGENT_MODEL in .env.") from None
        except anthropic.RateLimitError:
            raise _TurnFailed("We're experiencing high demand. Please try again in a moment.") from None
        except anthropic.BadRequestError as e:
            log.error("Claude API bad request: %s", e.message)
            raise _TurnFailed("Sorry, something went wrong. Please try again.") from None
        except anthropic.APIStatusError as e:
            log.error("Claude API error %s (request id %s)", e.status_code, getattr(e, "request_id", None))
            raise _TurnFailed("The assistant is temporarily unavailable. Please try again shortly.") from None
        except anthropic.APIConnectionError:
            raise _TurnFailed("I can't reach the assistant service right now. Please check the connection "
                              "and try again.") from None

        usage = getattr(response, "usage", None)
        if usage is not None:
            self.audit.event(
                self.session.session_id, "model_call", stop_reason=response.stop_reason,
                input_tokens=getattr(usage, "input_tokens", None),
                output_tokens=getattr(usage, "output_tokens", None),
                cache_read_tokens=getattr(usage, "cache_read_input_tokens", None),
                request_id=getattr(response, "_request_id", None),
            )
        return response


class _TurnFailed(Exception):
    def __init__(self, user_message: str) -> None:
        super().__init__(user_message)
        self.user_message = user_message


def _text_of(content: list[Any]) -> str:
    return "\n".join(b.text for b in content if getattr(b, "type", None) == "text" and b.text).strip()
