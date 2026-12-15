"""Check florist delivery availability and delivery fee for a location and date."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import FloristRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class CheckDeliveryAvailabilityTool(BaseTool):
    metadata = ToolMetadata(
        name="check_delivery_availability",
        domain="florist",
        description="Validate delivery location and delivery date.",
        input_schema={"location": FieldSpec(type=str, non_empty=True), "delivery_date": FieldSpec(type=str, non_empty=True)},
        output_schema={
            "deliverable": FieldSpec(type=bool),
            "zone": FieldSpec(type=str, required=False),
            "delivery_date": FieldSpec(type=str, required=False),
            "delivery_fee": FieldSpec(type=(int, float)),
            "reason": FieldSpec(type=str, required=False),
        },
        required_permissions=("florist:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: FloristRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        return self.repo.check_delivery_availability(args["location"], args["delivery_date"])
