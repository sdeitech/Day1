"""Get detailed florist product metadata."""

from __future__ import annotations

from typing import Any

from app.core.exceptions import ValidationError
from app.repositories.interfaces import FloristRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class GetProductDetailsTool(BaseTool):
    metadata = ToolMetadata(
        name="get_product_details",
        domain="florist",
        description="Fetch authoritative product price, stock, and bouquet options.",
        input_schema={"product_id": FieldSpec(type=str, non_empty=True)},
        output_schema={"product": FieldSpec(type=dict)},
        required_permissions=("florist:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: FloristRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        product = self.repo.get_product_details(args["product_id"])
        if not product:
            raise ValidationError(f"Product '{args['product_id']}' does not exist.")
        return {"product": product}
