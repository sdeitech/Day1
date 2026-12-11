"""Function-calling tools exposed to the LLM and their server-side executor.

The LLM only *requests* operations. Every rule that matters is enforced here, not in the prompt:
- identity must be verified (phone + name) before touching existing appointments;
- booking/rescheduling/cancelling requires a staged action confirmed in a *later* patient turn;
- the patient id always comes from the verified session, never from LLM arguments;
- all availability and bookings are real database operations.
"""
from __future__ import annotations

import json
import logging
import re
import uuid
from datetime import date, timedelta
from typing import Any

from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import DomainError
from app.core.timeutils import clinic_now, parse_iso_date, spoken_date, spoken_time, to_local
from app.models import ActorType, AppointmentSource, Clinic
from app.services import appointment_service as appts
from app.services import conversation_service, doctor_service, patient_service, slot_service, specialty_service
from app.sessions.state import CollectedPatient, OfferedSlot, PendingAction, SessionState

log = logging.getLogger(__name__)
MAX_VERIFICATION_ATTEMPTS = 3
_AFFIRMATIVE = re.compile(
    r"\b(yes|yeah|yep|yup|sure|ok(ay)?|go ahead|please do|book it|do it|confirm(ed)?|correct|that'?s right|"
    r"sounds good|perfect|absolutely|definitely|haan|ha)\b", re.IGNORECASE)
_NEGATIVE = re.compile(r"\b(no|nope|not|don'?t|wait|hold on|change|different|instead|cancel)\b", re.IGNORECASE)


def _fn(name: str, description: str, properties: dict, required: list[str] | None = None) -> dict:
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False},
        },
    }


_CONFIRM = {"type": "boolean", "description": "false to stage and get a summary to read back; true only after the patient explicitly agreed in their latest message."}

TOOL_SPECS: list[dict] = [
    _fn("get_specialties", "List the medical specialties offered by the clinic.", {}),
    _fn(
        "get_doctors", "List doctors, optionally filtered by specialty (free text such as 'cardiologist' or 'skin').",
        {"specialty": {"type": "string"}},
    ),
    _fn(
        "get_doctor_details", "Get a doctor's profile and weekly schedule. Provide doctor_id or doctor_name.",
        {"doctor_id": {"type": "integer"}, "doctor_name": {"type": "string"}},
    ),
    _fn(
        "check_availability",
        "Find real, currently free appointment slots on a date. Use specialty and/or doctor_id. Returns options and, "
        "if none, the next dates that have availability.",
        {
            "date": {"type": "string", "description": "YYYY-MM-DD in clinic local time"},
            "specialty": {"type": "string"},
            "doctor_id": {"type": "integer"},
            "time_preference": {"type": "string", "enum": ["morning", "afternoon", "evening", "any"]},
        },
        ["date"],
    ),
    _fn(
        "get_patient_details",
        "Verify a caller and load their record using phone number AND full name. Required before viewing or changing "
        "existing appointments. Returns found=false if no matching record.",
        {"phone": {"type": "string"}, "full_name": {"type": "string"}},
        ["phone", "full_name"],
    ),
    _fn(
        "register_patient",
        "Register a new patient right after get_patient_details returned found=false. Only full name and phone are "
        "needed — never ask for date of birth or email.",
        {"full_name": {"type": "string"}, "phone": {"type": "string"}},
        ["full_name", "phone"],
    ),
    _fn(
        "book_appointment", "Book a slot for the identified patient. Two-step: confirm=false to stage, then confirm=true.",
        {"slot_id": {"type": "integer"}, "reason": {"type": "string", "description": "Short non-clinical reason for visit"}, "confirm": _CONFIRM},
        ["slot_id", "confirm"],
    ),
    _fn(
        "reschedule_appointment", "Move a verified patient's appointment to a new slot. Two-step confirm.",
        {"appointment_id": {"type": "string", "description": "e.g. APT-10021"}, "new_slot_id": {"type": "integer"}, "confirm": _CONFIRM},
        ["appointment_id", "new_slot_id", "confirm"],
    ),
    _fn(
        "cancel_appointment", "Cancel a verified patient's appointment. Two-step confirm.",
        {"appointment_id": {"type": "string"}, "reason": {"type": "string"}, "confirm": _CONFIRM},
        ["appointment_id", "confirm"],
    ),
    _fn(
        "get_appointment_details",
        "Look up the verified patient's appointment by reference, or list their upcoming appointments if omitted.",
        {"appointment_id": {"type": "string"}},
    ),
    _fn(
        "transfer_to_human", "Hand the conversation over to a human receptionist.",
        {"reason": {"type": "string"}}, ["reason"],
    ),
    _fn(
        "update_intent", "Record the patient's current goal so context is kept across turns.",
        {"intent": {"type": "string", "enum": ["book_appointment", "reschedule_appointment", "cancel_appointment",
                                                "check_appointment", "doctor_information", "general_question", "other"]}},
        ["intent"],
    ),
]

# Short phrases spoken while slow tools run, so the caller is never left in silence.
FILLERS = {
    "check_availability": "Let me check the available appointments.",
    "get_patient_details": "Let me pull up your details.",
}
CONFIRM_FILLERS = {
    "book_appointment": "Great, booking that for you now.",
    "reschedule_appointment": "Okay, updating your appointment now.",
    "cancel_appointment": "Okay, one moment while I cancel that.",
}


def _surname(display_name: str) -> str:
    """'Dr. Sharma' -> 'Sharma' (what the agent actually says aloud)."""
    return display_name.replace("Dr.", "").replace("Dr ", "").strip().split()[-1]


def filler_for(name: str, raw_args: str) -> str | None:
    if name in CONFIRM_FILLERS:
        try:
            return CONFIRM_FILLERS[name] if json.loads(raw_args or "{}").get("confirm") else None
        except json.JSONDecodeError:
            return None
    return FILLERS.get(name)


# ---------- argument models ----------
class _Specialty(BaseModel):
    specialty: str | None = None


class _DoctorDetails(BaseModel):
    doctor_id: int | None = None
    doctor_name: str | None = None


class _Availability(BaseModel):
    date: str
    specialty: str | None = None
    doctor_id: int | None = None
    time_preference: str | None = None


class _Identify(BaseModel):
    phone: str
    full_name: str


class _Register(BaseModel):
    full_name: str
    phone: str


class _Book(BaseModel):
    slot_id: int
    reason: str | None = Field(default=None, max_length=300)
    confirm: bool = False


class _Reschedule(BaseModel):
    appointment_id: str
    new_slot_id: int
    confirm: bool = False


class _Cancel(BaseModel):
    appointment_id: str
    reason: str | None = Field(default=None, max_length=300)
    confirm: bool = False


class _Lookup(BaseModel):
    appointment_id: str | None = None


class _Transfer(BaseModel):
    reason: str


class _Intent(BaseModel):
    intent: str


class ToolExecutor:
    def __init__(self, db: AsyncSession, state: SessionState, clinic: Clinic, settings: Settings):
        self.db = db
        self.state = state
        self.clinic = clinic
        self.settings = settings
        self.handover_requested = False

    @property
    def _actor(self) -> appts.Actor:
        return appts.Actor(type=ActorType.VOICE_AGENT, ref="voice-agent", session_id=uuid.UUID(self.state.session_id))

    async def execute(self, name: str, raw_args: str) -> dict[str, Any]:
        handler = getattr(self, f"_t_{name}", None)
        if handler is None:
            return {"ok": False, "error": "unknown_tool", "message": f"Tool {name} does not exist."}
        try:
            args = json.loads(raw_args or "{}")
            if not isinstance(args, dict):
                raise ValueError("arguments must be an object")
            result = await handler(args)
            return {"ok": True, **result}
        except DomainError as exc:
            return {"ok": False, "error": exc.code, "message": exc.message, **({"details": exc.details} if exc.details else {})}
        except (ValidationError, ValueError, json.JSONDecodeError) as exc:
            return {"ok": False, "error": "invalid_arguments", "message": str(exc)[:300]}
        except Exception:
            log.exception("Tool %s failed", name)
            await self.db.rollback()
            return {"ok": False, "error": "internal_error", "message": "A system error occurred. Do not claim success."}

    # ---------- helpers ----------
    def _require_patient(self) -> uuid.UUID:
        if not self.state.patient.patient_id:
            raise DomainError(
                "patient_not_identified",
                "The patient is not identified yet. Ask for their full name and phone number, then call "
                "get_patient_details (and register_patient if not found).",
            )
        return uuid.UUID(self.state.patient.patient_id)

    def _spoken_confirmation(self, terms: list[str]) -> bool:
        """True when the agent's last question to the patient named every term (e.g. doctor + time) and the
        patient's latest message is a clear yes. This is explicit confirmation even if nothing was staged."""
        history = self.state.history
        idx = next((i for i in range(len(history) - 1, -1, -1) if history[i].get("role") == "user"), None)
        if idx is None:
            return False
        reply = str(history[idx].get("content") or "")
        question = next(
            (str(m.get("content") or "") for m in reversed(history[:idx])
             if m.get("role") == "assistant" and m.get("content")), "",
        )
        if not (_AFFIRMATIVE.search(reply) and not _NEGATIVE.search(reply)) or "?" not in question:
            return False
        q = question.lower()
        return all(t.lower() in q for t in terms if t)

    def _stage_or_confirm(
        self, action: str, params: dict, confirm: bool, summary: str, terms: list[str] | None = None,
    ) -> dict | None:
        """Return None when the action may execute now; otherwise stage it and return a confirmation request."""
        pending = self.state.pending_action
        if confirm and pending is not None and pending.action == action and pending.params == params \
                and pending.staged_turn < self.state.turn:
            self.state.pending_action = None
            return None
        if confirm and terms and self._spoken_confirmation(terms):
            self.state.pending_action = None
            return None
        self.state.pending_action = PendingAction(action=action, params=params, summary=summary, staged_turn=self.state.turn)
        note = (
            "NOT DONE YET — nothing has been booked, changed or cancelled. Read this summary to the patient, ask "
            "\"Shall I go ahead?\", and only after they say yes call again with confirm=true. Never tell the patient "
            "it is done unless a tool result says so."
        )
        return {"status": "confirmation_required", "completed": False, "summary": summary, "note": note}

    def _local_day(self, value: str) -> date:
        try:
            day = parse_iso_date(value)
        except ValueError:
            raise DomainError("invalid_date", "Date must be YYYY-MM-DD.") from None
        today = clinic_now(self.clinic.timezone).date()
        if day < today:
            raise DomainError("date_in_past", f"{day.isoformat()} is in the past. Today is {today.isoformat()}.")
        if day > today + timedelta(days=self.settings.slot_horizon_days):
            raise DomainError("date_too_far", f"Bookings open only {self.settings.slot_horizon_days} days ahead.")
        return day

    async def _slot_summary(self, slot_id: int) -> tuple[str, Any]:
        slot = await slot_service.get_slot(self.db, slot_id)
        if slot is None:
            raise DomainError("slot_not_found", "Unknown slot_id. Use a slot_id from check_availability.")
        local = to_local(slot.start_at, self.clinic.timezone)
        return f"{slot.doctor.display_name} ({slot.doctor.specialty.name}) on {spoken_date(local)} at {spoken_time(local)}", slot

    async def _owned_appointment(self, code: str):
        patient_id = self._require_patient()
        appt = await appts.get_appointment(self.db, code=code)
        if appt.patient_id != patient_id:
            # Same error as "not found" so we never confirm another patient's appointment exists.
            raise DomainError("appointment_not_found", "No appointment with that reference was found for this patient.")
        return appt

    # ---------- tools ----------
    async def _t_get_specialties(self, args: dict) -> dict:
        items = await specialty_service.list_specialties(self.db)
        return {"specialties": [{"name": s.name, "description": s.description} for s in items]}

    async def _t_get_doctors(self, args: dict) -> dict:
        a = _Specialty(**args)
        specialty = await specialty_service.resolve_specialty(self.db, a.specialty) if a.specialty else None
        if a.specialty and specialty is None:
            names = [s.name for s in await specialty_service.list_specialties(self.db)]
            raise DomainError("unknown_specialty", f"No specialty matches '{a.specialty}'. Available: {', '.join(names)}.")
        if specialty:
            self.state.specialty = specialty.name
        doctors = await doctor_service.list_doctors(self.db, self.clinic.id, specialty.id if specialty else None)
        return {
            "doctors": [
                {"doctor_id": d.id, "name": d.display_name, "full_name": d.full_name, "specialty": d.specialty.name,
                 "qualifications": d.qualifications, "years_experience": d.years_experience, "languages": d.languages}
                for d in doctors
            ]
        }

    async def _t_get_doctor_details(self, args: dict) -> dict:
        a = _DoctorDetails(**args)
        if a.doctor_id is not None:
            doctor = await doctor_service.get_doctor(self.db, a.doctor_id, self.clinic.id)
        elif a.doctor_name:
            matches = await doctor_service.find_doctor_by_name(self.db, self.clinic.id, a.doctor_name)
            if not matches:
                raise DomainError("doctor_not_found", f"No doctor named '{a.doctor_name}'.")
            if len(matches) > 1:
                return {"multiple_matches": [{"doctor_id": d.id, "name": d.full_name, "specialty": d.specialty.name} for d in matches]}
            doctor = matches[0]
        else:
            raise DomainError("invalid_arguments", "Provide doctor_id or doctor_name.")
        self.state.doctor_id, self.state.doctor_name = doctor.id, doctor.display_name
        return {
            "doctor_id": doctor.id, "name": doctor.display_name, "full_name": doctor.full_name,
            "specialty": doctor.specialty.name, "qualifications": doctor.qualifications, "bio": doctor.bio,
            "languages": doctor.languages, "years_experience": doctor.years_experience,
            "consultation_fee": str(doctor.consultation_fee) if doctor.consultation_fee is not None else None,
            "weekly_schedule": doctor_service.describe_schedule(doctor),
        }

    async def _t_check_availability(self, args: dict) -> dict:
        a = _Availability(**args)
        day = self._local_day(a.date)
        specialty = None
        if a.specialty:
            specialty = await specialty_service.resolve_specialty(self.db, a.specialty)
            if specialty is None:
                names = [s.name for s in await specialty_service.list_specialties(self.db)]
                raise DomainError("unknown_specialty", f"No specialty matches '{a.specialty}'. Available: {', '.join(names)}.")
        if a.doctor_id is not None:
            doctor = await doctor_service.get_doctor(self.db, a.doctor_id, self.clinic.id)
            self.state.doctor_id, self.state.doctor_name = doctor.id, doctor.display_name
        elif specialty is None:
            raise DomainError("missing_specialty", "Ask which specialty or doctor the patient wants first.")
        pref = None if (a.time_preference in (None, "any")) else a.time_preference
        self.state.preferred_date = day.isoformat()
        self.state.time_preference = a.time_preference
        if specialty:
            self.state.specialty = specialty.name
        slots = await slot_service.find_available_slots(
            self.db, self.clinic, day=day, specialty_id=specialty.id if specialty else None, doctor_id=a.doctor_id,
            time_preference=pref, lead_minutes=self.settings.min_booking_lead_minutes,
            limit=self.settings.max_slots_returned,
        )
        self.state.offered_slots = [
            OfferedSlot(option=i + 1, slot_id=s.slot_id, doctor_id=s.doctor_id, doctor=s.doctor_name,
                        specialty=s.specialty, date=s.start_at.date().isoformat(), time=spoken_time(s.start_at))
            for i, s in enumerate(slots)
        ]
        result: dict[str, Any] = {
            "date": day.isoformat(), "spoken_date": spoken_date(day),
            "slots": [o.model_dump() for o in self.state.offered_slots],
        }
        if not slots:
            nxt = await slot_service.next_available_dates(
                self.db, self.clinic, after=day, specialty_id=specialty.id if specialty else None,
                doctor_id=a.doctor_id, time_preference=pref, lead_minutes=self.settings.min_booking_lead_minutes,
            )
            result["next_available_dates"] = [{"date": d.isoformat(), "spoken": spoken_date(d)} for d in nxt]
        return result

    async def _t_get_patient_details(self, args: dict) -> dict:
        a = _Identify(**args)
        if self.state.verification_failures >= MAX_VERIFICATION_ATTEMPTS:
            raise DomainError(
                "verification_locked",
                "Too many failed verification attempts. Offer to transfer the caller to a human receptionist.",
            )
        patient = await patient_service.verify_identity(self.db, phone=a.phone, full_name=a.full_name)
        if patient is None:
            self.state.verification_failures += 1
            return {
                "found": False,
                "message": "No record matches that name and phone number. For a NEW booking, call register_patient "
                "immediately with this same name and phone (ask nothing else). For an EXISTING appointment, ask them to "
                "re-check the number and name.",
            }
        await self._set_patient(patient)
        upcoming = await appts.list_patient_appointments(self.db, patient.id)
        return {
            "found": True, "full_name": patient.full_name,
            "upcoming_appointments": [appts.describe(x, self.clinic.timezone) for x in upcoming],
        }

    async def _t_register_patient(self, args: dict) -> dict:
        a = _Register(**{k: v for k, v in args.items() if k in ("full_name", "phone")})
        patient, created = await patient_service.register_patient(self.db, full_name=a.full_name, phone=a.phone)
        await self._set_patient(patient)
        return {"registered": created, "already_existed": not created, "full_name": patient.full_name}

    async def _set_patient(self, patient) -> None:
        self.state.patient = CollectedPatient(
            patient_id=str(patient.id), full_name=patient.full_name, phone_last4=patient.phone[-4:], verified=True
        )
        await conversation_service.set_patient(self.db, uuid.UUID(self.state.session_id), patient.id)

    async def _t_book_appointment(self, args: dict) -> dict:
        a = _Book(**args)
        patient_id = self._require_patient()
        summary, slot = await self._slot_summary(a.slot_id)
        if slot.status.value != "AVAILABLE":
            raise DomainError("slot_unavailable", "That slot is no longer available. Check availability again.")
        local = to_local(slot.start_at, self.clinic.timezone)
        gate = self._stage_or_confirm(
            "book_appointment", {"slot_id": a.slot_id}, a.confirm,
            f"Appointment for {self.state.patient.full_name} with {summary}",
            terms=[_surname(slot.doctor.display_name), spoken_time(local).split()[0]],
        )
        if gate:
            self.state.selected_slot_id = a.slot_id
            self.state.booking_status = "awaiting_confirmation"
            return gate
        appt = await appts.book_appointment(
            self.db, slot_id=a.slot_id, patient_id=patient_id, actor=self._actor, source=AppointmentSource.VOICE_AGENT,
            reason=a.reason, lead_minutes=self.settings.min_booking_lead_minutes,
        )
        self.state.booking_status = "booked"
        self.state.last_appointment_code = appt.appointment_code
        self.state.offered_slots = []
        self.state.selected_slot_id = None
        return {"status": "booked", "appointment": appts.describe(appt, self.clinic.timezone)}

    async def _t_reschedule_appointment(self, args: dict) -> dict:
        a = _Reschedule(**args)
        code = a.appointment_id.strip().upper()
        appt = await self._owned_appointment(code)
        new_summary, _ = await self._slot_summary(a.new_slot_id)
        old = appts.describe(appt, self.clinic.timezone)
        new_slot = await slot_service.get_slot(self.db, a.new_slot_id)
        gate = self._stage_or_confirm(
            "reschedule_appointment", {"appointment_id": code, "new_slot_id": a.new_slot_id}, a.confirm,
            f"Move {code} from {old['doctor']} on {old['spoken_date']} at {old['time']} to {new_summary}",
            terms=[_surname(new_slot.doctor.display_name), spoken_time(to_local(new_slot.start_at, self.clinic.timezone)).split()[0]],
        )
        if gate:
            self.state.booking_status = "awaiting_reschedule_confirmation"
            return gate
        updated = await appts.reschedule_appointment(
            self.db, code=code, new_slot_id=a.new_slot_id, actor=self._actor,
            lead_minutes=self.settings.min_booking_lead_minutes, expected_patient_id=appt.patient_id,
        )
        self.state.booking_status = "rescheduled"
        self.state.last_appointment_code = code
        self.state.offered_slots = []
        return {"status": "rescheduled", "appointment": appts.describe(updated, self.clinic.timezone)}

    async def _t_cancel_appointment(self, args: dict) -> dict:
        a = _Cancel(**args)
        code = a.appointment_id.strip().upper()
        appt = await self._owned_appointment(code)
        d = appts.describe(appt, self.clinic.timezone)
        gate = self._stage_or_confirm(
            "cancel_appointment", {"appointment_id": code}, a.confirm,
            f"Cancel {code} with {d['doctor']} on {d['spoken_date']} at {d['time']}",
            terms=["cancel", _surname(d["doctor"]), d["time"].split()[0]],
        )
        if gate:
            self.state.booking_status = "awaiting_cancel_confirmation"
            return gate
        cancelled = await appts.cancel_appointment(
            self.db, code=code, actor=self._actor, reason=a.reason, expected_patient_id=appt.patient_id
        )
        self.state.booking_status = "cancelled"
        self.state.last_appointment_code = code
        return {"status": "cancelled", "appointment": appts.describe(cancelled, self.clinic.timezone)}

    async def _t_get_appointment_details(self, args: dict) -> dict:
        a = _Lookup(**args)
        if a.appointment_id:
            appt = await self._owned_appointment(a.appointment_id.strip().upper())
            return {"appointment": appts.describe(appt, self.clinic.timezone)}
        patient_id = self._require_patient()
        upcoming = await appts.list_patient_appointments(self.db, patient_id)
        return {"upcoming_appointments": [appts.describe(x, self.clinic.timezone) for x in upcoming]}

    async def _t_transfer_to_human(self, args: dict) -> dict:
        a = _Transfer(**args)
        await conversation_service.request_handover(self.db, uuid.UUID(self.state.session_id), a.reason)
        self.state.status = "handover"
        self.handover_requested = True
        return {
            "status": "handover_requested",
            "message": "A receptionist has been notified and will continue with this patient. Tell the patient "
            f"briefly; they can also call the clinic on {self.clinic.phone or 'the main number'}.",
        }

    async def _t_update_intent(self, args: dict) -> dict:
        a = _Intent(**args)
        self.state.intent = a.intent
        return {"intent": a.intent}
