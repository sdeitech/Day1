"""Per-session orchestration: tries the configured LLM agents in order, then the offline agent.

Order in auto mode: Claude (if Anthropic credentials exist) -> Gemini (if GEMINI_API_KEY is set) -> offline.
"""
from __future__ import annotations

import logging
import threading
from typing import Any

from app.agent.claude_agent import ClaudeAgent
from app.agent.gemini_agent import GeminiAgent
from app.agent.mock_agent import MockAgent
from app.config import Settings
from app.services.dispatcher import ToolDispatcher
from app.services.registry import BusinessRegistry

log = logging.getLogger(__name__)
MAX_HISTORY = 20


class Orchestrator:
    def __init__(self, settings: Settings, registry: BusinessRegistry, dispatcher: ToolDispatcher,
                 gemini_client: Any = None, claude_client: Any = None):
        self.settings = settings
        self.registry = registry
        self.mock = MockAgent(registry, dispatcher)
        self.providers: list[tuple[str, Any]] = []  # (name, agent) in the order they are tried
        self.unavailable: list[str] = []
        mode = settings.agent_mode

        if mode in {"auto", "claude"}:
            if settings.claude_credentials or settings.anthropic_api_key or claude_client is not None:
                self.providers.append(("claude", ClaudeAgent(
                    settings.claude_model, registry, dispatcher, effort=settings.claude_effort,
                    api_key=settings.anthropic_api_key, client=claude_client)))
            elif mode == "claude":
                self.unavailable.append("AGENT_MODE=claude but no Anthropic credentials (ANTHROPIC_API_KEY "
                                        "or `ant auth login`) were found")
        if mode in {"auto", "gemini"}:
            if settings.gemini_api_key or gemini_client is not None:
                self.providers.append(("gemini", GeminiAgent(
                    settings.gemini_api_key or "", settings.gemini_model, registry, dispatcher,
                    client=gemini_client)))
            elif mode == "gemini":
                self.unavailable.append("AGENT_MODE=gemini but GEMINI_API_KEY is not configured")

        self._sessions: dict[str, list[dict]] = {}
        self._lock = threading.Lock()

    @property
    def mode(self) -> str:
        return self.providers[0][0] if self.providers else "mock"

    @property
    def model(self) -> str:
        return self.providers[0][1].model if self.providers else "offline-rules"

    def history(self, session_id: str) -> list[dict]:
        with self._lock:
            return list(self._sessions.get(session_id, []))

    def reset(self, session_id: str) -> None:
        with self._lock:
            self._sessions.pop(session_id, None)
        self.mock.reset(session_id)

    def chat(self, session_id: str, message: str) -> dict:
        history = self.history(session_id)
        result, mode, reasons = None, "mock", list(self.unavailable)

        if self.providers and self.mock.has_draft(session_id):
            # an unfinished offline slot-filling draft keeps the conversation offline until it completes
            reasons.append("Finishing a request that was started in offline mode")
        else:
            for name, agent in self.providers:
                try:
                    result, mode = agent.respond(history, message), name
                    break
                except Exception as exc:  # nothing was executed: safe to try the next provider
                    log.warning("%s call failed, trying next provider: %s", name, exc)
                    reasons.append(f"{name.title()} request failed ({type(exc).__name__}: {str(exc)[:160]})")

        if result is None:
            result = self.mock.respond(session_id, message)

        with self._lock:
            turns = self._sessions.setdefault(session_id, [])
            turns += [{"role": "user", "content": message}, {"role": "assistant", "content": result["reply"]}]
            del turns[:-MAX_HISTORY]

        response = {**result, "mode": mode}
        if reasons:
            response["fallback_reason"] = "; ".join(reasons)
        return response
