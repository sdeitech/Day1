"""Cancel an existing florist order (requires ownership + confirmation)."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import FloristRepository
from app.tools.base import BaseTool, FieldSpec, RetryPolicy, RiskLevel, ToolMetadata


class CancelOrderTool(BaseTool):
    metadata = ToolMetadata(
        name="cancel_order",
        domain="florist",
        description="Cancel a florist order owned by the user.",
        input_schema={"order_id": FieldSpec(type=str, non_empty=True), "user_id": FieldSpec(type=str, non_empty=True)},
        output_schema={"order_id": FieldSpec(type=str), "status": FieldSpec(type=str), "user_id": FieldSpec(type=str)},
        required_permissions=("florist:write",),
        risk_level=RiskLevel.HIGH,
        retry_policy=RetryPolicy(max_retries=0),
        requires_confirmation=True,
    )

    def __init__(self, repo: FloristRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        order = self.repo.cancel_order(args["order_id"], args["user_id"])
        return {"order_id": order["order_id"], "status": order["status"], "user_id": order["user_id"]}
