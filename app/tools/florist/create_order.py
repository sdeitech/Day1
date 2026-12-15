"""Create a florist order (high-risk, confirmation-required, idempotent)."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import FloristRepository
from app.tools.base import BaseTool, FieldSpec, RetryPolicy, RiskLevel, ToolMetadata


class CreateOrderTool(BaseTool):
    metadata = ToolMetadata(
        name="create_order",
        domain="florist",
        description="Create a florist order with idempotency protection.",
        input_schema={
            "user_id": FieldSpec(type=str, non_empty=True),
            "customer_name": FieldSpec(type=str, non_empty=True),
            "customer_contact": FieldSpec(type=str, non_empty=True),
            "recipient_name": FieldSpec(type=str, required=False),
            "product_id": FieldSpec(type=str, non_empty=True),
            "bouquet_preference": FieldSpec(type=str, non_empty=True),
            "quantity": FieldSpec(type=int, min_value=1),
            "delivery_date": FieldSpec(type=str, non_empty=True),
            "delivery_location": FieldSpec(type=str, non_empty=True),
            "total_amount": FieldSpec(type=(int, float), min_value=0.0),
            "idempotency_key": FieldSpec(type=str, non_empty=True),
        },
        output_schema={
            "order_id": FieldSpec(type=str),
            "user_id": FieldSpec(type=str),
            "customer_name": FieldSpec(type=str),
            "customer_contact": FieldSpec(type=str),
            "recipient_name": FieldSpec(type=str),
            "product_id": FieldSpec(type=str),
            "product_name": FieldSpec(type=str),
            "bouquet_preference": FieldSpec(type=str),
            "quantity": FieldSpec(type=int),
            "delivery_date": FieldSpec(type=str),
            "delivery_location": FieldSpec(type=str),
            "total_amount": FieldSpec(type=(int, float)),
            "status": FieldSpec(type=str),
            "idempotency_key": FieldSpec(type=str),
        },
        required_permissions=("florist:write",),
        risk_level=RiskLevel.HIGH,
        retry_policy=RetryPolicy(max_retries=0),
        idempotent=True,
        requires_confirmation=True,
    )

    def __init__(self, repo: FloristRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        return self.repo.create_order(
            user_id=args["user_id"],
            customer_name=args["customer_name"],
            customer_contact=args["customer_contact"],
            recipient_name=args.get("recipient_name") or args["customer_name"],
            product_id=args["product_id"],
            bouquet_preference=args["bouquet_preference"],
            quantity=args["quantity"],
            delivery_date=args["delivery_date"],
            delivery_location=args["delivery_location"],
            total_amount=float(args["total_amount"]),
            idempotency_key=args["idempotency_key"],
        )
