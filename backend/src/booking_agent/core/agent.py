"""Domain-independent agent core, built on the OpenAI Agents SDK.

This module contains no domain-specific logic whatsoever. A
`DomainConfig` (clinic, hotel, florist, food, ...) supplies the tool
set, the system prompt, and an `apply_tool_result` callback that
updates `TaskState` from a tool's result. Which tool(s) are
consequential enough to require explicit human approval is not known
to this module either — that is metadata on each `ToolDefinition`
itself (`requires_approval`), enforced generically by `PolicyEngine`.

Provider-agnostic by design: the Agents SDK's LiteLLM model extension
(`LitellmModel`) lets `LLM_MODEL` select any LiteLLM-supported provider
("anthropic/...", "openai/...", "gemini/...", "groq/...", "azure/...",
and more) without changing this code — only `config.py`'s environment
variables change.

Generic execution lifecycle (see docs/Architecture_Design.md for the
full walkthrough):
    user input -> LLM (intent/entity reasoning, tool selection; via Agents SDK Runner)
               -> structured TaskState (source of truth, not LLM memory)
               -> PolicyEngine (approval/guardrail check, before execution)
               -> tool execution (domain's service, with timeout/retry — tool_registry.py)
               -> result validation
               -> context update (apply_tool_result)
               -> final natural-language response
"""

from __future__ import annotations

import functools
import inspect
from datetime import date

from agents import Agent as SDKAgent
from agents import FunctionTool, Runner, function_tool, set_tracing_disabled
from agents.exceptions import MaxTurnsExceeded
from agents.extensions.models.litellm_model import LitellmModel

from ..config import Settings, load_settings
from ..domains.base import DomainConfig
from .context import TaskState
from .policy import PolicyEngine
from .tool_registry import ToolDefinition, execute_tool_definition

# Tracing would otherwise export conversation/tool data to OpenAI's
# trace collector by default, even when the configured LLM_MODEL is a
# different provider (e.g. Anthropic via LiteLLM) — disabled so no
# provider's conversation data is sent anywhere but that provider.
set_tracing_disabled(True)

_MULTILINGUAL_INSTRUCTION = (
    "Always reply in the same language the user is writing in (detect it "
    "from their latest message), regardless of what language this prompt "
    "or any tool result is written in. If the user switches language "
    "mid-conversation, switch with them. Keep tool names and structured "
    "data (dates, times, references) as-is; only the natural-language "
    "parts of your reply should be translated."
)

# The explicit-approval guardrail (_maybe_record_approval below) is a
# code-level check, not an LLM judgment call, so it must recognize
# "yes"/"no" across the languages real users will actually type/speak —
# not an exhaustive list of every language LiteLLM's providers support,
# but covering common ones so the guardrail doesn't silently fail to
# recognize a non-English confirmation (which would just re-prompt the
# user, never bypass the gate — see PolicyEngine for why a miss here is
# safe-by-default, not a security hole).
_APPROVE_WORDS = {
    # English
    "yes", "y", "confirm", "yes please", "yes, confirm", "ok", "okay",
    # Spanish / Italian
    "si", "sí", "confirmar", "vale",
    # French
    "oui", "confirmer", "d'accord",
    # German
    "ja", "bestätigen",
    # Hindi (romanized + Devanagari)
    "haan", "हाँ", "ha",
    # Portuguese
    "sim",
    # Italian
    "confermo",
    # Chinese (simplified)
    "是", "确认", "好的",
    # Arabic
    "نعم",
}
_REJECT_WORDS = {
    # English
    "no", "n", "cancel", "no thanks",
    # Spanish / Portuguese / Italian
    "cancelar",
    # French
    "non", "annuler",
    # German
    "nein", "abbrechen",
    # Hindi
    "nahi", "नहीं",
    # Portuguese
    "não",
    # Chinese
    "不", "取消",
    # Arabic
    "لا",
}


class Agent:
    """The Core Agent: generic reasoning and task orchestration.

    Holds no business-domain assumptions — everything domain-specific
    comes from the `DomainConfig` passed in at construction time.
    """

    def __init__(self, domain: DomainConfig, settings: Settings | None = None) -> None:
        self.domain = domain
        self._settings = settings or load_settings()
        if not self._settings.has_llm_credential:
            raise RuntimeError(
                "No LLM API key found. Set LLM_API_KEY, or a provider-specific key "
                "(ANTHROPIC_API_KEY, OPENAI_API_KEY, GROQ_API_KEY, GEMINI_API_KEY, ...) "
                "matching LLM_MODEL's provider. Copy .env.example to .env and set one."
            )
        self._policy = PolicyEngine()
        self.state: TaskState = domain.new_state()
        self._input_items: list = []
        self._sdk_agent = SDKAgent(
            name=domain.label,
            instructions=self._build_instructions,
            tools=[self._wrap_tool(tool_def) for tool_def in domain.tool_specs.values()],
            model=LitellmModel(model=self._settings.llm_model, api_key=self._settings.llm_api_key),
        )

    def handle_message(self, user_text: str) -> str:
        self._maybe_record_approval(user_text)
        self._input_items.append({"role": "user", "content": user_text})

        try:
            result = Runner.run_sync(
                self._sdk_agent,
                self._input_items,
                max_turns=self._settings.max_iterations,
            )
        except MaxTurnsExceeded:
            return (
                "I was unable to complete this request within the allowed number of "
                "steps. Could you confirm what you'd like to do next?"
            )

        self._input_items = result.to_input_list()
        return result.final_output

    def _build_instructions(self, _run_context, _agent) -> str:
        # Models have no reliable notion of "today" on their own (training
        # cutoff, no wall-clock access) — without this, a smaller/local
        # model asked for "today"/"tomorrow" will guess a date, often a
        # wrong one, call a tool with it, and then (correctly, given its
        # wrong premise) report back whatever that tool returned. This is
        # domain-independent, so it belongs here, not in any one prompt.
        today_line = (
            f"Today's real date is {date.today().isoformat()} (YYYY-MM-DD). "
            "Resolve any relative date the user gives (\"today\", \"tomorrow\", "
            "\"next Friday\") to an absolute YYYY-MM-DD date yourself before "
            "calling any tool that takes a date — never pass a relative date "
            "word as a tool argument, and never guess a date from your own "
            "training data.\n"
            "Likewise, always convert any time the user gives to 24-hour "
            "HH:MM format yourself before calling a tool (e.g. \"8pm\" -> "
            "\"20:00\", \"9:30am\" -> \"09:30\") — never pass a 12-hour or "
            "informal time string as a tool argument. If a tool call fails "
            "because of a format you passed incorrectly, fix the format and "
            "retry — do not report or invent alternative times that the tool "
            "itself did not actually return."
        )
        return (
            f"{self.domain.system_prompt}\n\n"
            f"{_MULTILINGUAL_INSTRUCTION}\n\n"
            f"{today_line}\n\n"
            f"Current structured task state: {self.state}\n"
        )

    def _wrap_tool(self, tool_def: ToolDefinition) -> FunctionTool:
        """Wrap a domain tool handler so every call is validated,
        policy-checked, state-synced, and executed with timeout/retry —
        independent of which domain or LLM provider is involved.
        """
        handler_signature = inspect.signature(tool_def.handler)

        @functools.wraps(tool_def.handler)
        def wrapped(*args, **kwargs):
            bound = handler_signature.bind(*args, **kwargs)
            bound.apply_defaults()
            tool_input = dict(bound.arguments)

            decision = self._policy.evaluate_tool_call(tool_def, self.state)
            if not decision.allowed:
                return {"status": "error", "error": decision.reason}

            result = execute_tool_definition(tool_def, tool_input)
            self.domain.apply_tool_result(tool_def.name, tool_input, result, self.state)
            return result

        return function_tool(wrapped, name_override=tool_def.name, description_override=tool_def.description)

    def _maybe_record_approval(self, user_text: str) -> None:
        """Only treat yes/no as an approval decision while one is pending."""
        if not self.state.is_ready_to_execute() or self.state.execution_status == "confirmed":
            return
        normalized = user_text.strip().lower()
        if normalized in _APPROVE_WORDS:
            self.confirm_action()
        elif normalized in _REJECT_WORDS:
            self.reject_action()

    def confirm_action(self) -> None:
        self.state.approval_status = "approved"

    def reject_action(self) -> None:
        self.state.approval_status = "rejected"
        self.state.execution_status = None
