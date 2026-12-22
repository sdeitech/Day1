"""Clinic appointment tools."""
from __future__ import annotations

from backend.bookings.services import clinic_service
from guardrails.tool_guard import check_can_prepare

from .base import ToolContext, ToolSpec, obj
from .schemas import DoctorAvailabilityInput, PrepareAppointmentInput, SearchClinicsInput


def search_clinics(ctx: ToolContext, inp: SearchClinicsInput) -> dict:
    clinics = clinic_service.search_clinics(inp.specialty, inp.city)
    result = {"ok": True, "count": len(clinics), "clinics": clinics}
    if not clinics:
        result["hint"] = ("No match. Available specialties: "
                          + ", ".join(clinic_service.list_specialties())
                          + ". Clinics are in Pune and Mumbai.")
    return result


def get_doctor_availability(ctx: ToolContext, inp: DoctorAvailabilityInput) -> dict:
    return {"ok": True, **clinic_service.get_available_slots(inp.doctor_id, inp.date)}


def prepare_appointment(ctx: ToolContext, inp: PrepareAppointmentInput) -> dict:
    check_can_prepare(ctx.state, max_pending=ctx.max_pending_bookings)
    hold = clinic_service.hold_appointment(
        doctor_id=inp.doctor_id, start_time=inp.start_time, patient_name=inp.patient_name,
        patient_phone=inp.patient_phone, patient_email=inp.patient_email or "",
        reason=inp.reason)
    pending = ctx.state.add_pending(kind="clinic_appointment",
                                    provider_reference=hold["reference"], summary=hold,
                                    expires_at=hold["hold_expires_at"])
    return {"ok": True, "status": "held_awaiting_user_confirmation",
            "confirmation_token": pending.token, "summary": hold,
            "next_action": "Show this summary to the user and ask them to confirm. Call "
                           "confirm_booking only after they agree in their next message."}


SPECS = [
    ToolSpec(
        name="search_clinics",
        description=(
            "Search clinics and their doctors by medical specialty and/or city. Call this "
            "whenever the user wants a doctor's appointment, to find valid doctor_ids, fees "
            "and working days. Map symptoms to a specialty (e.g. skin rash -> "
            "Dermatologist, child fever -> Pediatrician, tooth pain -> Dentist, general "
            "illness -> General Physician). Omit filters to list everything."),
        input_schema=obj({
            "specialty": {"type": "string", "description": "Specialty, e.g. 'Dermatologist'."},
            "city": {"type": "string", "description": "City name, e.g. 'Pune'."},
        }, []),
        input_model=SearchClinicsInput, handler=search_clinics),
    ToolSpec(
        name="get_doctor_availability",
        description=(
            "Get the real-time free appointment slots (HH:MM, local time) for one doctor on "
            "one date. Call this before offering or booking any time, and again if the user "
            "changes the date. Returns an empty list with a note if the doctor does not "
            "work that day."),
        input_schema=obj({
            "doctor_id": {"type": "integer", "description": "doctor_id from search_clinics."},
            "date": {"type": "string", "format": "date", "description": "YYYY-MM-DD."},
        }, ["doctor_id", "date"]),
        input_model=DoctorAvailabilityInput, handler=get_doctor_availability),
    ToolSpec(
        name="prepare_appointment",
        description=(
            "Validate a clinic appointment and place a temporary hold on the slot. Call only "
            "when you have the doctor, an available slot, patient full name, phone number "
            "and reason for visit. Returns a summary and a confirmation_token; it does NOT "
            "book. Present the summary and get the user's explicit confirmation, then call "
            "confirm_booking."),
        input_schema=obj({
            "doctor_id": {"type": "integer"},
            "start_time": {"type": "string",
                           "description": "Local slot start, ISO format YYYY-MM-DDTHH:MM."},
            "patient_name": {"type": "string", "description": "Patient's full name."},
            "patient_phone": {"type": "string", "description": "Contact phone number."},
            "patient_email": {"type": "string", "description": "Optional email."},
            "reason": {"type": "string", "description": "Short reason for the visit."},
        }, ["doctor_id", "start_time", "patient_name", "patient_phone", "reason"]),
        input_model=PrepareAppointmentInput, handler=prepare_appointment, idempotent=False),
]
