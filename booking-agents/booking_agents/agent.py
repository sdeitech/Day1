"""Channel-agnostic, model-agnostic booking agent engine.

A `Business` supplies a system prompt and tools. `BookingAgent.chat(session_id, text)`
runs one customer message through the chosen model provider (Gemini, OpenAI or Claude)
and returns the reply. Any channel (website chat, WhatsApp, Instagram, SMS,
a voice bot) only needs to call that one method, via the HTTP API in server.py.
"""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable
from zoneinfo import ZoneInfo

from . import guardrails
from .providers import Provider, get_provider
from .store import Store

log = logging.getLogger(__name__)

BUSY_REPLY = "Sorry, I'm having trouble right now. Please send your message again in a minute, or call us directly."
HANDOFF_REPLY = "Sorry, I can't help with that here. Please call us directly and our team will assist you."


class ToolError(Exception):
    """Raised by tool handlers for problems the model should explain to the customer."""


@dataclass
class Tool:
    name: str
    description: str
    input_schema: dict
    handler: Callable[..., Any]

    def spec(self) -> dict:
        return {"name": self.name, "description": self.description, "input_schema": self.input_schema}


@dataclass
class Business:
    key: str
    name: str
    timezone: str
    system_prompt: str
    tools: list[Tool] = field(default_factory=list)
    kind: str = ""                   # "appointments" or "orders"
    medical: bool = False            # turns on emergency + medical-advice guardrails
    emergency_note: str = ""

    def tool(self, name: str) -> Tool:
        for t in self.tools:
            if t.name == name:
                return t
        raise KeyError(name)


class BookingAgent:
    def __init__(self, business: Business, store: Store, provider: Provider | None = None):
        self.business = business
        self.store = store
        self.provider = provider or get_provider()
        self._specs = [t.spec() for t in business.tools]

    def _session_key(self, session_id: str) -> str:
        # History is stored in the provider's own format, so keep providers apart.
        return f"{self.provider.name}:{session_id}"

    def chat(self, session_id: str, text: str) -> str:
        return self.chat_detailed(session_id, text)["reply"]

    def chat_detailed(self, session_id: str, text: str) -> dict:
        """Like chat(), but also says which guardrail (if any) acted. Used by the demo UI."""
        biz = self.business
        key = self._session_key(session_id)
        guard = guardrails.check_input(text, f"{biz.key}:{session_id}")
        if guard.blocked:
            return {"reply": guard.reply, "guardrail": guard.reason}
        text = guard.text
        if biz.medical:
            urgent = guardrails.emergency_reply(text, biz.emergency_note)
            if urgent:
                log.warning("emergency guardrail for %s/%s", biz.key, guardrails.mask_phone(session_id))
                history = self.store.load_messages(biz.key, key)
                history += self._exchange(text, urgent)
                self.store.save_messages(biz.key, key, history)
                return {"reply": urgent, "guardrail": "emergency"}
        history = self.store.load_messages(biz.key, key)
        now = datetime.now(ZoneInfo(biz.timezone))
        context = (f"Current local date and time: {now:%A %d %B %Y, %I:%M %p} ({biz.timezone}). "
                   f"Customer channel id: {session_id}.")
        try:
            reply = self.provider.turn(history, biz.system_prompt, self._specs, text, context, self._run_tool)
        except Exception:
            # Model API down or rate limited: don't save a half-finished turn.
            log.exception("provider %s failed for %s/%s", self.provider.name, biz.key,
                          guardrails.mask_phone(session_id))
            return {"reply": BUSY_REPLY, "guardrail": "model_unavailable"}
        fired = None
        if reply is None:
            reply, fired = HANDOFF_REPLY, "model_declined"
            history.append(self._assistant_note(reply))
        else:
            reply, fired = guardrails.check_output(reply, biz.medical)
            if fired:
                history.append(self._user_note("[The previous reply was blocked by a safety filter.]"))
                history.append(self._assistant_note(reply))
        self.store.save_messages(biz.key, key, history)
        return {"reply": reply, "guardrail": fired}

    def reset(self, session_id: str) -> None:
        self.store.reset_session(self.business.key, self._session_key(session_id))

    def _user_note(self, text: str) -> dict:
        if self.provider.name == "gemini":
            return {"role": "user", "parts": [{"text": text}]}
        return {"role": "user", "content": text}

    def _exchange(self, user_text: str, reply: str) -> list[dict]:
        return [self._user_note(user_text), self._assistant_note(reply)]

    def _assistant_note(self, text: str) -> dict:
        if self.provider.name == "gemini":
            return {"role": "model", "parts": [{"text": text}]}
        return {"role": "assistant", "content": text}  # Claude and OpenAI share this shape

    def _run_tool(self, name: str, args: dict) -> tuple[str, bool]:
        try:
            result = self.business.tool(name).handler(**args)
            out = json.dumps(result, default=str), False
        except (ToolError, KeyError, TypeError, ValueError) as e:
            out = f"Error: {e}", True
        log.info("tool %s(%s) -> %s", name, guardrails.mask_phone(str(args)), guardrails.mask_phone(out[0][:200]))
        return out
