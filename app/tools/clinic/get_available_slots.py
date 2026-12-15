"""Get open appointment slots for a doctor on a given date."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import ClinicRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class GetAvailableSlotsTool(BaseTool):
    metadata = ToolMetadata(
        name="get_available_slots",
        domain="clinic",
        description="List available appointment time slots for a doctor and date.",
        input_schema={
            "doctor_id": FieldSpec(type=str, non_empty=True),
            "date": FieldSpec(type=str, non_empty=True),
            "time_preference": FieldSpec(type=str, required=False),
        },
        output_schema={"doctor_id": FieldSpec(type=str), "date": FieldSpec(type=str), "slots": FieldSpec(type=list)},
        required_permissions=("clinic:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: ClinicRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        slots = self.repo.get_available_slots(args["doctor_id"], args["date"], args.get("time_preference"))
        return {"doctor_id": args["doctor_id"], "date": args["date"], "slots": slots}
