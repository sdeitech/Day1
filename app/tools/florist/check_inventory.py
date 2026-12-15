"""Check flower inventory and offer alternatives if insufficient."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import FloristRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class CheckInventoryTool(BaseTool):
    metadata = ToolMetadata(
        name="check_inventory",
        domain="florist",
        description="Check deterministic stock count for a product and quantity.",
        input_schema={"product_id": FieldSpec(type=str, non_empty=True), "quantity": FieldSpec(type=int, min_value=1)},
        output_schema={
            "product_id": FieldSpec(type=str),
            "name": FieldSpec(type=str),
            "requested_quantity": FieldSpec(type=int),
            "available_stock": FieldSpec(type=int),
            "sufficient": FieldSpec(type=bool),
            "alternatives": FieldSpec(type=list),
        },
        required_permissions=("florist:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: FloristRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        return self.repo.check_inventory(args["product_id"], args["quantity"])
