"""Unified PolicyEngine coordinating all guardrails."""

from __future__ import annotations

import time
from collections import defaultdict, deque
from typing import Any

from app.core.exceptions import GuardrailViolationError
from app.guardrails.confirmation_manager import ConfirmationManager
from app.guardrails.input_validator import InputValidator
from app.guardrails.output_validator import OutputValidator
from app.guardrails.permission_manager import PermissionManager
from app.models.execution import ExecutionRecord
from app.tools.base import BaseTool


class PolicyEngine:
    """Central non-bypassable guardrails facade."""

    def __init__(self, *, rate_limit_per_minute: int = 60, permission_manager: PermissionManager | None = None) -> None:
        self.rate_limit_per_minute = rate_limit_per_minute
        self.permissions = permission_manager or PermissionManager()
        self._requests: dict[str, deque[float]] = defaultdict(deque)

    def check_rate_limit(self, user_id: str) -> None:
        now = time.monotonic()
        q = self._requests[user_id]
        while q and now - q[0] > 60.0:
            q.popleft()
        if len(q) >= self.rate_limit_per_minute:
            raise GuardrailViolationError("Rate limit exceeded. Please wait before submitting more requests.")
        q.append(now)

    def validate_input(self, user_id: str, message: str) -> str:
        self.check_rate_limit(user_id)
        return InputValidator.validate(message)

    def authorize_tool_execution(
        self,
        *,
        user_id: str,
        tool: BaseTool,
        args: dict[str, Any],
        confirmed: bool,
        current_invocations: int,
        max_invocations: int,
    ) -> None:
        if current_invocations >= max_invocations:
            raise GuardrailViolationError(f"Execution limit reached: exceeded max tool invocations ({max_invocations}).")
        self.permissions.check_tool_permission(user_id, tool, args)
        if ConfirmationManager.requires_confirmation(tool) and not confirmed:
            # Handled cleanly by pausing for approval in the execution engine.
            return

    @staticmethod
    def validate_output(execution: ExecutionRecord, response_text: str) -> str:
        return OutputValidator.validate(execution, response_text)
