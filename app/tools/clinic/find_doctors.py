"""Find clinic doctors by specialization."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import ClinicRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class FindDoctorsTool(BaseTool):
    metadata = ToolMetadata(
        name="find_doctors",
        domain="clinic",
        description="Search clinic doctors matching a medical specialization.",
        input_schema={"specialization": FieldSpec(type=str, non_empty=True)},
        output_schema={"doctors": FieldSpec(type=list), "count": FieldSpec(type=int)},
        required_permissions=("clinic:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: ClinicRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        doctors = self.repo.find_doctors(args["specialization"])
        return {"doctors": doctors, "count": len(doctors)}
