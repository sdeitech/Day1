"""Verify an existing florist order."""

from __future__ import annotations

from typing import Any

from app.core.exceptions import ToolExecutionError
from app.repositories.interfaces import FloristRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class VerifyOrderTool(BaseTool):
    metadata = ToolMetadata(
        name="verify_order",
        domain="florist",
        description="Verify order creation and authoritative status.",
        input_schema={
            "order_id": FieldSpec(type=str, required=False, non_empty=True),
            "idempotency_key": FieldSpec(type=str, required=False, non_empty=True),
            "user_id": FieldSpec(type=str, non_empty=True),
        },
        output_schema={"verified": FieldSpec(type=bool), "order": FieldSpec(type=dict, required=False)},
        required_permissions=("florist:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: FloristRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        order = None
        if args.get("order_id"):
            order = self.repo.get_order(args["order_id"])
        elif args.get("idempotency_key"):
            order = self.repo.find_order_by_idempotency(args["idempotency_key"])
        else:
            raise ToolExecutionError("order_id or idempotency_key is required.", retryable=False)

        if not order or order["user_id"] != args["user_id"]:
            return {"verified": False}
        return {"verified": order["status"] == "confirmed", "order": order}
