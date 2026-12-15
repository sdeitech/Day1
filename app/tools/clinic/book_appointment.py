"""Book a clinic appointment (high-risk, confirmation-required, idempotent)."""

from __future__ import annotations

from typing import Any

from app.repositories.interfaces import ClinicRepository
from app.tools.base import BaseTool, FieldSpec, RetryPolicy, RiskLevel, ToolMetadata


class BookAppointmentTool(BaseTool):
    metadata = ToolMetadata(
        name="book_appointment",
        domain="clinic",
        description="Book a confirmed clinic appointment with idempotency protection.",
        input_schema={
            "user_id": FieldSpec(type=str, non_empty=True),
            "patient_name": FieldSpec(type=str, non_empty=True),
            "contact": FieldSpec(type=str, non_empty=True),
            "doctor_id": FieldSpec(type=str, non_empty=True),
            "date": FieldSpec(type=str, non_empty=True),
            "slot": FieldSpec(type=str, non_empty=True),
            "appointment_type": FieldSpec(type=str, required=False),
            "idempotency_key": FieldSpec(type=str, non_empty=True),
        },
        output_schema={
            "appointment_id": FieldSpec(type=str),
            "user_id": FieldSpec(type=str),
            "patient_name": FieldSpec(type=str),
            "contact": FieldSpec(type=str),
            "doctor_id": FieldSpec(type=str),
            "doctor_name": FieldSpec(type=str),
            "specialization": FieldSpec(type=str),
            "date": FieldSpec(type=str),
            "slot": FieldSpec(type=str),
            "appointment_type": FieldSpec(type=str),
            "clinic_room": FieldSpec(type=str),
            "status": FieldSpec(type=str),
            "idempotency_key": FieldSpec(type=str),
        },
        required_permissions=("clinic:write",),
        risk_level=RiskLevel.HIGH,
        retry_policy=RetryPolicy(max_retries=0),  # Non-idempotent-blind-retry forbidden; verify-before-retry used instead.
        idempotent=True,
        requires_confirmation=True,
    )

    def __init__(self, repo: ClinicRepository) -> None:
        self.repo = repo

    async def run(self, args: dict[str, Any]) -> dict[str, Any]:
        return self.repo.book_appointment(
            user_id=args["user_id"],
            patient_name=args["patient_name"],
            contact=args["contact"],
            doctor_id=args["doctor_id"],
            date_str=args["date"],
            slot=args["slot"],
            appointment_type=args.get("appointment_type") or "in-person",
            idempotency_key=args["idempotency_key"],
        )
