"""Deterministically calculate florist order total (never LLM math)."""

from __future__ import annotations

from typing import Any

from app.core.exceptions import ValidationError
from app.repositories.interfaces import FloristRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata

BOUQUET_SURCHARGE: dict[str, float] = {
    "classic wrap": 0.0,
    "hand-tied": 50.0,
    "luxury box": 150.0,
    "glass vase": 200.0,
}
TAX_RATE = 0.05


class CalculateOrderTotalTool(BaseTool):
    metadata = ToolMetadata(
        name="calculate_order_total",
        domain="florist",
        description="Deterministically calculate subtotal, bouquet fee, delivery fee, tax, and grand total.",
        input_schema={
            "product_id": FieldSpec(type=str, non_empty=True),
            "quantity": FieldSpec(type=int, min_value=1),
            "bouquet_preference": FieldSpec(type=str, non_empty=True),
            "delivery_fee": FieldSpec(type=(int, float), min_value=0.0),
        },
        output_schema={
            "unit_price": FieldSpec(type=(int, float)),
            "subtotal": FieldSpec(type=(int, float)),
            "bouquet_surcharge": FieldSpec(type=(int, float)),
            "delivery_fee": FieldSpec(type=(int, float)),
            "tax": FieldSpec(type=(int, float)),
            "total_amount": FieldSpec(type=(int, float)),
        },
        required_permissions=("florist:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: FloristRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        product = self.repo.get_product_details(args["product_id"])
        if not product:
            raise ValidationError(f"Product '{args['product_id']}' not found.")
        unit_price = float(product["unit_price"])
        subtotal = round(unit_price * args["quantity"], 2)
        surcharge = BOUQUET_SURCHARGE.get(args["bouquet_preference"].lower(), 0.0)
        delivery_fee = float(args["delivery_fee"])
        tax = round((subtotal + surcharge) * TAX_RATE, 2)
        total = round(subtotal + surcharge + delivery_fee + tax, 2)
        return {
            "unit_price": unit_price,
            "subtotal": subtotal,
            "bouquet_surcharge": surcharge,
            "delivery_fee": delivery_fee,
            "tax": tax,
            "total_amount": total,
        }
