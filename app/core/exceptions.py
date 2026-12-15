"""Typed exceptions for the AI Agent Framework."""

from __future__ import annotations


class AgentFrameworkError(Exception):
    """Base exception for all framework errors."""


class ValidationError(AgentFrameworkError):
    """Raised when input, output, or tool arguments fail schema validation."""


class GuardrailViolationError(AgentFrameworkError):
    """Raised when input, intent, permissions, or policy guardrails block an operation."""


class ToolNotFoundError(AgentFrameworkError):
    """Raised when attempting to invoke an unregistered tool."""


class ToolExecutionError(AgentFrameworkError):
    """Raised when a tool fails during execution."""

    def __init__(self, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.retryable = retryable


class ToolTimeoutError(ToolExecutionError):
    """Raised when a tool invocation exceeds its configured timeout."""

    def __init__(self, message: str) -> None:
        super().__init__(message, retryable=True)


class StateTransitionError(AgentFrameworkError):
    """Raised on an invalid task or execution state transition."""


class PlanningError(AgentFrameworkError):
    """Raised when the intelligence layer produces an invalid or cyclic plan."""
