"""Confirmation manager enforcing explicit human approval for sensitive operations."""

from __future__ import annotations

from app.tools.base import BaseTool, RiskLevel

SENSITIVE_TOOLS = {
    "book_appointment",
    "cancel_appointment",
    "reschedule_appointment",
    "create_order",
    "cancel_order",
}


class ConfirmationManager:
    """Determines whether an operation requires explicit user approval."""

    @staticmethod
    def requires_confirmation(tool: BaseTool) -> bool:
        return (
            tool.metadata.requires_confirmation
            or tool.metadata.risk_level == RiskLevel.HIGH
            or tool.metadata.name in SENSITIVE_TOOLS
        )
