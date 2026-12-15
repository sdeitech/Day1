"""Cancel an existing clinic appointment (requires ownership + confirmation)."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import ClinicRepository
from app.tools.base import BaseTool, FieldSpec, RetryPolicy, RiskLevel, ToolMetadata


class CancelAppointmentTool(BaseTool):
    metadata = ToolMetadata(
        name="cancel_appointment",
        domain="clinic",
        description="Cancel an existing appointment owned by the user.",
        input_schema={"appointment_id": FieldSpec(type=str, non_empty=True), "user_id": FieldSpec(type=str, non_empty=True)},
        output_schema={"appointment_id": FieldSpec(type=str), "status": FieldSpec(type=str), "user_id": FieldSpec(type=str)},
        required_permissions=("clinic:write",),
        risk_level=RiskLevel.HIGH,
        retry_policy=RetryPolicy(max_retries=0),
        requires_confirmation=True,
    )

    def __init__(self, repo: ClinicRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        appt = self.repo.cancel_appointment(args["appointment_id"], args["user_id"])
        return {"appointment_id": appt["appointment_id"], "status": appt["status"], "user_id": appt["user_id"]}
