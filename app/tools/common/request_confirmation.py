"""Tool to request explicit user confirmation before sensitive operations."""

from __future__ import annotations

from typing import Any

from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class RequestConfirmationTool(BaseTool):
    metadata = ToolMetadata(
        name="request_confirmation",
        domain="common",
        description="Pause and ask user for explicit approval before committing a sensitive operation.",
        input_schema={"summary": FieldSpec(type=str, non_empty=True), "action": FieldSpec(type=str, non_empty=True)},
        output_schema={"summary": FieldSpec(type=str), "action": FieldSpec(type=str), "status": FieldSpec(type=str)},
        risk_level=RiskLevel.LOW,
    )

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        return {"summary": args["summary"], "action": args["action"], "status": "waiting_for_approval"}
