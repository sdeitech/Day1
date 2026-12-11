"""Domain Configuration layer: the contract every domain (clinic,
hotel, florist, food, ...) implements to plug into the generic core
(`core/agent.py`). A domain supplies *what* to do (tools, prompt,
required slots) and *how to interpret its own tool results*
(`apply_tool_result`) — never anything about *how* to orchestrate,
authorize, or execute, which stays in the domain-independent core.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from ..core.context import TaskState
from ..core.tool_registry import ToolDefinition


@dataclass(frozen=True)
class RuleField:
    """One step of the optional, LLM-free rule-based wizard (see
    `core/rule_based_agent.py`). `name` is the key the field is stored
    under in `TaskState.slots` — it must match the key a tool's
    `required_args` expects, or a key only `resolver` itself consumes.
    """

    name: str
    prompt: str
    # Receives the already-collected TaskState too, so a later field's
    # resolver (e.g. "which doctor") can use an earlier field's result
    # (e.g. the clinic already chosen) — not just the raw text answer.
    resolver: Callable[[str, TaskState], dict[str, str] | None] | None = None
    retry_on_unavailable: bool = False


@dataclass(frozen=True)
class DomainConfig:
    key: str
    label: str
    required_fields: tuple[str, ...]
    tool_specs: dict[str, ToolDefinition]
    system_prompt: str
    apply_tool_result: Callable[[str, dict, dict, TaskState], None]
    greeting: str
    # Optional: only needed for the LLM-free rule-based mode
    # (core/rule_based_agent.py). Left empty, a domain simply isn't
    # usable in that mode — the LLM-backed core.agent.Agent is
    # unaffected either way.
    rule_based_fields: tuple[RuleField, ...] = ()
    availability_tool_name: str | None = None

    def new_state(self) -> TaskState:
        return TaskState(required_fields=self.required_fields)

    @property
    def consequential_tool_name(self) -> str | None:
        """The name of the tool (if any) marked `requires_approval=True` —
        derived from tool metadata, not separately declared, so a domain
        can never have its approval gate and its tool list disagree.
        """
        for name, tool_def in self.tool_specs.items():
            if tool_def.requires_approval:
                return name
        return None
