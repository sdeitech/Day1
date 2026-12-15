"""Check whether a doctor is available on a given date."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import ClinicRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class CheckDoctorAvailabilityTool(BaseTool):
    metadata = ToolMetadata(
        name="check_doctor_availability",
        domain="clinic",
        description="Check if a doctor is working and has capacity on a specific ISO date.",
        input_schema={"doctor_id": FieldSpec(type=str, non_empty=True), "date": FieldSpec(type=str, non_empty=True)},
        output_schema={
            "doctor_id": FieldSpec(type=str),
            "date": FieldSpec(type=str),
            "available": FieldSpec(type=bool),
            "open_slot_count": FieldSpec(type=int, required=False),
            "reason": FieldSpec(type=str, required=False),
        },
        required_permissions=("clinic:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: ClinicRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        return self.repo.check_doctor_availability(args["doctor_id"], args["date"])
