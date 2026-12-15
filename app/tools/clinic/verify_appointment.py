"""Verify an existing clinic appointment."""

from __future__ import annotations

from typing import Any

from app.core.exceptions import ToolExecutionError
from app.repositories.interfaces import ClinicRepository
from app.tools.base import BaseTool, FieldSpec, RiskLevel, ToolMetadata


class VerifyAppointmentTool(BaseTool):
    metadata = ToolMetadata(
        name="verify_appointment",
        domain="clinic",
        description="Verify that an appointment exists and inspect its authoritative status.",
        input_schema={
            "appointment_id": FieldSpec(type=str, required=False, non_empty=True),
            "idempotency_key": FieldSpec(type=str, required=False, non_empty=True),
            "user_id": FieldSpec(type=str, non_empty=True),
        },
        output_schema={
            "verified": FieldSpec(type=bool),
            "appointment": FieldSpec(type=dict, required=False),
        },
        required_permissions=("clinic:read",),
        risk_level=RiskLevel.LOW,
    )

    def __init__(self, repo: ClinicRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        appt = None
        if args.get("appointment_id"):
            appt = self.repo.get_appointment(args["appointment_id"])
        elif args.get("idempotency_key"):
            appt = self.repo.find_appointment_by_idempotency(args["idempotency_key"])
        else:
            raise ToolExecutionError("appointment_id or idempotency_key is required for verification.", retryable=False)

        if not appt:
            return {"verified": False}
        if appt["user_id"] != args["user_id"]:
            return {"verified": False}
        return {"verified": appt["status"] == "confirmed", "appointment": appt}
