"""Reschedule an existing clinic appointment (requires ownership + confirmation)."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import ClinicRepository
from app.tools.base import BaseTool, FieldSpec, RetryPolicy, RiskLevel, ToolMetadata


class RescheduleAppointmentTool(BaseTool):
    metadata = ToolMetadata(
        name="reschedule_appointment",
        domain="clinic",
        description="Reschedule a confirmed appointment owned by the user to a new date and slot.",
        input_schema={
            "appointment_id": FieldSpec(type=str, non_empty=True),
            "user_id": FieldSpec(type=str, non_empty=True),
            "new_date": FieldSpec(type=str, non_empty=True),
            "new_slot": FieldSpec(type=str, non_empty=True),
        },
        output_schema={
            "appointment_id": FieldSpec(type=str),
            "date": FieldSpec(type=str),
            "slot": FieldSpec(type=str),
            "status": FieldSpec(type=str),
        },
        required_permissions=("clinic:write",),
        risk_level=RiskLevel.HIGH,
        retry_policy=RetryPolicy(max_retries=0),
        requires_confirmation=True,
    )

    def __init__(self, repo: ClinicRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        appt = self.repo.reschedule_appointment(args["appointment_id"], args["user_id"], args["new_date"], args["new_slot"])
        return {"appointment_id": appt["appointment_id"], "date": appt["date"], "slot": appt["slot"], "status": appt["status"]}
