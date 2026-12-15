"""Tool to request missing required information from the user."""

from __future__ import annotations

from typing import Any

from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class AskUserTool(BaseTool):
    metadata = ToolMetadata(
        name="ask_user",
        domain="common",
        description="Prompt the user for missing required fields.",
        input_schema={"question": FieldSpec(type=str, non_empty=True), "missing_fields": FieldSpec(type=list)},
        output_schema={"question": FieldSpec(type=str), "missing_fields": FieldSpec(type=list), "status": FieldSpec(type=str)},
        risk_level=RiskLevel.LOW,
    )

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        return {"question": args["question"], "missing_fields": args["missing_fields"], "status": "waiting_for_user"}
