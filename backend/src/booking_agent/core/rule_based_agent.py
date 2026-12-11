"""A deterministic, LLM-free agent — no API key, no cost, fully offline.

Trades away everything an LLM provides (free-text understanding,
flexible phrasing, multilingual replies, reasoning about what to ask
next) for a fixed question-by-question wizard driven by
`DomainConfig.rule_based_fields`. It reuses the exact same
`ToolDefinition`s, `PolicyEngine`, and mock/real services as the
LLM-backed `core.agent.Agent` — only the "what do I ask/do next?"
decision stops being made by a model and becomes a simple linear state
machine instead. This exists specifically so the full booking flow
(including the approval guardrail) can be exercised end-to-end with
zero LLM provider cost — see docs/Architecture_Design.md and
docs/Known_Limitations.md for exactly what this mode can't do.

A domain with no `rule_based_fields` configured simply doesn't support
this mode (`RuleBasedAgent` raises `ValueError` at construction) — the
LLM-backed agent is unaffected either way.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from .agent import _APPROVE_WORDS, _REJECT_WORDS
from .context import TaskState
from .policy import PolicyEngine
from .tool_registry import ToolDefinition, execute_tool_definition

if TYPE_CHECKING:
    from ..domains.base import DomainConfig


def _build_tool_input(tool_def: ToolDefinition, state: TaskState) -> dict:
    """TaskState.slots are always strings; coerce to each arg's declared
    JSON-schema type (currently only "integer" needs it) before calling
    the real handler — generic, not a per-domain special case.
    """
    properties = tool_def.input_schema.get("properties", {})
    tool_input: dict = {}
    for key in tool_def.required_args:
        value = state.slots.get(key)
        if value is not None and properties.get(key, {}).get("type") == "integer":
            try:
                value = int(value)
            except ValueError:
                pass
        tool_input[key] = value
    return tool_input


class RuleBasedAgent:
    def __init__(self, domain: DomainConfig) -> None:
        if not domain.rule_based_fields:
            raise ValueError(
                f"Domain {domain.key!r} has no rule_based_fields configured — "
                "it does not support the LLM-free rule-based mode."
            )
        self.domain = domain
        self.state: TaskState = domain.new_state()
        self._policy = PolicyEngine()
        self._field_index = 0
        self._awaiting_confirmation = False

    def handle_message(self, user_text: str) -> str:
        text = user_text.strip()
        if self._awaiting_confirmation:
            return self._handle_confirmation(text)

        fields = self.domain.rule_based_fields
        if self._field_index < len(fields):
            field = fields[self._field_index]
            values = field.resolver(text, self.state) if field.resolver else {field.name: text}
            if not values:
                return f"Sorry, I couldn't match that. {field.prompt}"
            self.state.set_slots(**values)
            self._field_index += 1
            if self._field_index < len(fields):
                return fields[self._field_index].prompt
            return self._run_availability_check()

        return self._run_availability_check()

    def _run_availability_check(self) -> str:
        tool_name = self.domain.availability_tool_name
        if tool_name:
            tool_def = self.domain.tool_specs[tool_name]
            tool_input = _build_tool_input(tool_def, self.state)
            result = execute_tool_definition(tool_def, tool_input)
            self.domain.apply_tool_result(tool_name, tool_input, result, self.state)
            if self.state.availability_status != "available":
                alternatives = result.get("alternatives")
                retry_index = next(
                    (i for i, f in enumerate(self.domain.rule_based_fields) if f.retry_on_unavailable),
                    0,
                )
                self._field_index = retry_index
                alt_text = f" Alternatives: {alternatives}." if alternatives else ""
                return (
                    f"Sorry, that's not available.{alt_text} "
                    f"{self.domain.rule_based_fields[retry_index].prompt}"
                )

        self._awaiting_confirmation = True
        return f"Here's what I have: {self.state.slots}. Shall I proceed? (yes/no)"

    def _handle_confirmation(self, text: str) -> str:
        normalized = text.lower()
        if normalized in _APPROVE_WORDS:
            self.state.approval_status = "approved"
            tool_def = self.domain.tool_specs[self.domain.consequential_tool_name]
            decision = self._policy.evaluate_tool_call(tool_def, self.state)
            if not decision.allowed:
                return decision.reason
            tool_input = _build_tool_input(tool_def, self.state)
            result = execute_tool_definition(tool_def, tool_input)
            self.domain.apply_tool_result(tool_def.name, tool_input, result, self.state)
            self._awaiting_confirmation = False
            if result.get("status") == "confirmed":
                return f"All set! Reference: {result.get('booking_reference')}"
            return f"Sorry, that didn't go through: {result}"
        if normalized in _REJECT_WORDS:
            self._awaiting_confirmation = False
            self.state = self.domain.new_state()
            self._field_index = 0
            return "Okay, cancelled. Let's start over. " + self.domain.rule_based_fields[0].prompt
        return "Please reply yes or no to confirm."
