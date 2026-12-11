"""Per-conversation state kept in Redis while a session is active."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class OfferedSlot(BaseModel):
    option: int
    slot_id: int
    doctor_id: int
    doctor: str
    specialty: str
    date: str
    time: str


class PendingAction(BaseModel):
    """A booking/cancel/reschedule staged for explicit patient confirmation."""

    action: Literal["book_appointment", "reschedule_appointment", "cancel_appointment"]
    params: dict[str, Any]
    summary: str
    staged_turn: int


class CollectedPatient(BaseModel):
    patient_id: str | None = None
    full_name: str | None = None
    phone_last4: str | None = None
    verified: bool = False  # True once phone+name matched an existing record or a record was registered


class SessionState(BaseModel):
    session_id: str
    clinic_id: str
    turn: int = 0
    status: Literal["active", "handover", "ended"] = "active"

    # Booking context the agent must not re-ask for.
    intent: str | None = None
    specialty: str | None = None
    doctor_id: int | None = None
    doctor_name: str | None = None
    preferred_date: str | None = None
    time_preference: str | None = None
    offered_slots: list[OfferedSlot] = Field(default_factory=list)
    selected_slot_id: int | None = None
    patient: CollectedPatient = Field(default_factory=CollectedPatient)
    pending_action: PendingAction | None = None
    booking_status: str | None = None
    last_appointment_code: str | None = None
    emergency_flagged: bool = False
    verification_failures: int = 0
    greeted: bool = False

    transcript_consent: bool = True
    # OpenAI-format chat history (without the system prompt).
    history: list[dict[str, Any]] = Field(default_factory=list)

    def context_summary(self) -> str:
        lines = []
        for label, value in [
            ("Current intent", self.intent),
            ("Specialty", self.specialty),
            ("Doctor", f"{self.doctor_name} (id {self.doctor_id})" if self.doctor_id else None),
            ("Preferred date", self.preferred_date),
            ("Time preference", self.time_preference),
            ("Booking status", self.booking_status),
            ("Last appointment reference", self.last_appointment_code),
        ]:
            if value:
                lines.append(f"- {label}: {value}")
        if self.patient.patient_id:
            lines.append(
                f"- Patient identified: {self.patient.full_name} (phone ending {self.patient.phone_last4}) — "
                "do NOT ask for name/phone again."
            )
        else:
            lines.append("- Patient not identified yet.")
        if self.offered_slots:
            lines.append("- Options last offered to the patient (use these slot_ids for 'the first/second option'):")
            for s in self.offered_slots:
                lines.append(f"    {s.option}) slot_id={s.slot_id} {s.doctor} ({s.specialty}) {s.date} at {s.time}")
        if self.pending_action:
            lines.append(
                f"- AWAITING PATIENT CONFIRMATION for {self.pending_action.action}: {self.pending_action.summary}. "
                "If the patient clearly agrees, call the same tool again with the same arguments and confirm=true."
            )
        if self.emergency_flagged:
            lines.append("- Emergency guidance was already given in this conversation.")
        return "\n".join(lines) or "- (nothing collected yet)"
