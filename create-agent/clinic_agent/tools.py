"""Tool definitions exposed to Claude and the dispatcher that executes them.

Security model:
- The verified patient is held in server-side SessionState. Tools never accept a
  patient_id from the model, so the model cannot act on another patient's record.
- Every write (register, book, reschedule, cancel) is validated first, then the
  patient must explicitly confirm via the `confirm` callback (human-in-the-loop)
  before anything is committed.
- Verification attempts are rate-limited per session.
- Errors returned to the model are safe, user-facing messages; internal errors
  are logged and replaced by a generic message.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from typing import Any, Callable

from .audit import AuditLog
from .services import BookingError, ClinicService, mask_phone

log = logging.getLogger(__name__)

# confirm(title, details) -> True if the patient explicitly approves.
ConfirmFn = Callable[[str, dict[str, Any]], bool]


@dataclass
class SessionState:
    session_id: str
    patient_id: int | None = None
    patient_first_name: str | None = None
    failed_verifications: int = 0
    locked: bool = False
    meta: dict[str, Any] = field(default_factory=dict)


def _obj(properties: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required, "additionalProperties": False}


_DATE = {"type": "string", "description": "Date in YYYY-MM-DD format."}
_DATETIME = {"type": "string", "description": "Clinic-local date and time, format YYYY-MM-DD HH:MM (24-hour)."}

TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "name": "get_clinic_info",
        "description": "Get clinic name, address, phone, emergency number, specialties offered, and booking rules.",
        "input_schema": _obj({}, []),
    },
    {
        "name": "list_doctors",
        "description": "List active doctors with their specialty and weekly working hours. "
                       "Optionally filter by specialty (exact name from get_clinic_info).",
        "input_schema": _obj({"specialty": {"type": "string", "description": "Specialty name to filter by."}}, []),
    },
    {
        "name": "find_available_slots",
        "description": "Find open appointment slots. Filter by specialty or a specific doctor_id, and an optional "
                       "date range (max 14 days; defaults to the next 7 days). Returns up to 20 earliest slots.",
        "input_schema": _obj({
            "specialty": {"type": "string", "description": "Specialty name."},
            "doctor_id": {"type": "integer", "description": "Specific doctor ID from list_doctors."},
            "date_from": _DATE,
            "date_to": _DATE,
        }, []),
    },
    {
        "name": "verify_patient",
        "description": "Identify a returning patient by phone number and date of birth. Required before viewing "
                       "or changing appointments. Limited attempts per conversation.",
        "input_schema": _obj({
            "phone": {"type": "string", "description": "Patient phone number."},
            "date_of_birth": _DATE,
        }, ["phone", "date_of_birth"]),
    },
    {
        "name": "register_patient",
        "description": "Register a new patient. The patient is asked to confirm their details before saving. "
                       "On success the patient is identified for this conversation.",
        "input_schema": _obj({
            "full_name": {"type": "string", "description": "Patient's full name."},
            "phone": {"type": "string", "description": "Patient phone number."},
            "date_of_birth": _DATE,
            "email": {"type": "string", "description": "Optional email address."},
        }, ["full_name", "phone", "date_of_birth"]),
    },
    {
        "name": "book_appointment",
        "description": "Book an appointment for the identified patient. The slot must come from "
                       "find_available_slots. The patient is asked for final confirmation before it is saved.",
        "input_schema": _obj({
            "doctor_id": {"type": "integer", "description": "Doctor ID."},
            "start_time": _DATETIME,
            "reason": {"type": "string", "description": "Brief reason for the visit, in the patient's words."},
        }, ["doctor_id", "start_time", "reason"]),
    },
    {
        "name": "list_my_appointments",
        "description": "List the identified patient's upcoming appointments.",
        "input_schema": _obj({}, []),
    },
    {
        "name": "reschedule_appointment",
        "description": "Move one of the identified patient's upcoming appointments to a new time with the same "
                       "doctor. The patient is asked for final confirmation before it is saved.",
        "input_schema": _obj({
            "appointment_id": {"type": "integer", "description": "Appointment ID from list_my_appointments."},
            "new_start_time": _DATETIME,
        }, ["appointment_id", "new_start_time"]),
    },
    {
        "name": "cancel_appointment",
        "description": "Cancel one of the identified patient's upcoming appointments. The patient is asked for "
                       "final confirmation before it is cancelled.",
        "input_schema": _obj({
            "appointment_id": {"type": "integer", "description": "Appointment ID from list_my_appointments."},
        }, ["appointment_id"]),
    },
    {
        "name": "request_human_callback",
        "description": "Ask clinic staff to call the patient back, for requests you cannot handle "
                       "(billing, medical questions, complaints, special needs, repeated failures).",
        "input_schema": _obj({
            "summary": {"type": "string", "description": "Short, non-clinical summary of what the patient needs."},
            "callback_phone": {"type": "string", "description": "Phone number to call back, if not identified."},
        }, ["summary"]),
    },
]

# Strict mode: the API guarantees tool inputs match the schema exactly.
TOOLS: list[dict[str, Any]] = [{**t, "strict": True} for t in TOOL_DEFINITIONS]
_TOOL_NAMES = {t["name"] for t in TOOL_DEFINITIONS}
_NEEDS_PATIENT = {"book_appointment", "list_my_appointments", "reschedule_appointment", "cancel_appointment"}


class ToolBox:
    def __init__(self, service: ClinicService, session: SessionState, confirm: ConfirmFn, audit: AuditLog) -> None:
        self.service = service
        self.session = session
        self.confirm = confirm
        self.audit = audit

    # Public entry point --------------------------------------------------
    def execute(self, name: str, tool_input: Any) -> tuple[str, bool]:
        """Run a tool. Returns (json_result, is_error)."""
        sid = self.session.session_id
        if name not in _TOOL_NAMES:
            return self._err(f"Unknown tool '{name}'.")
        if not isinstance(tool_input, dict):
            return self._err("Tool input must be an object.")
        if name in _NEEDS_PATIENT and self.session.patient_id is None:
            self.audit.event(sid, "tool_blocked", tool=name, why="patient_not_identified")
            return self._err("The patient is not identified yet. Use verify_patient or register_patient first.")
        try:
            result = getattr(self, f"_t_{name}")(**tool_input)
            self.audit.event(sid, "tool_ok", tool=name, status=result.get("status", "ok"),
                             appointment_id=result.get("appointment_id"))
            return json.dumps(result, sort_keys=True, default=str), False
        except BookingError as e:
            self.audit.event(sid, "tool_rejected", tool=name)
            return self._err(str(e))
        except TypeError:
            self.audit.event(sid, "tool_bad_input", tool=name)
            return self._err("Invalid or missing arguments for this tool.")
        except Exception:  # never leak internals to the model / patient
            log.exception("Tool %s failed", name)
            self.audit.event(sid, "tool_internal_error", tool=name)
            return self._err("An internal error occurred. Please try again, or offer a human callback.")

    @staticmethod
    def _err(message: str) -> tuple[str, bool]:
        return json.dumps({"error": message}), True

    def _declined(self, action: str) -> dict[str, Any]:
        return {"status": "not_confirmed",
                "message": f"The patient did not confirm the {action}. Nothing was changed. "
                           "Ask what they would like to change."}

    # Tools ---------------------------------------------------------------
    def _t_get_clinic_info(self) -> dict[str, Any]:
        return self.service.clinic_info()

    def _t_list_doctors(self, specialty: str | None = None) -> dict[str, Any]:
        return {"doctors": self.service.list_doctors(specialty)}

    def _t_find_available_slots(self, specialty: str | None = None, doctor_id: int | None = None,
                                date_from: str | None = None, date_to: str | None = None) -> dict[str, Any]:
        return self.service.find_available_slots(specialty, doctor_id, date_from, date_to)

    def _t_verify_patient(self, phone: str, date_of_birth: str) -> dict[str, Any]:
        s = self.session
        if s.locked:
            raise BookingError("Too many verification attempts. For security, please call the clinic "
                               f"at {self.service.settings.clinic_phone}.")
        row = self.service.verify_patient(phone, date_of_birth)
        if row is None:
            s.failed_verifications += 1
            if s.failed_verifications >= self.service.settings.max_verification_attempts:
                s.locked = True
                self.audit.event(s.session_id, "verification_locked")
            # Generic message: do not reveal whether the phone number exists.
            raise BookingError("We could not verify those details. Please check the phone number and date of "
                               "birth, or register as a new patient.")
        s.patient_id, s.patient_first_name = int(row["id"]), row["full_name"].split()[0]
        s.failed_verifications = 0
        self.audit.event(s.session_id, "patient_verified", patient_id=s.patient_id)
        return {"status": "verified", "first_name": s.patient_first_name}

    def _t_register_patient(self, full_name: str, phone: str, date_of_birth: str,
                            email: str | None = None) -> dict[str, Any]:
        data = self.service.validate_registration(full_name, phone, date_of_birth, email)
        details = {"Full name": data["full_name"], "Phone": data["phone"],
                   "Date of birth": data["date_of_birth"], "Email": data["email"] or "-"}
        if not self.confirm("Register new patient", details):
            return self._declined("registration")
        pid = self.service.register_patient(data)
        self.session.patient_id, self.session.patient_first_name = pid, data["full_name"].split()[0]
        self.audit.event(self.session.session_id, "patient_registered", patient_id=pid)
        return {"status": "registered", "first_name": self.session.patient_first_name,
                "phone_on_file": mask_phone(data["phone"])}

    def _t_book_appointment(self, doctor_id: int, start_time: str, reason: str) -> dict[str, Any]:
        b = self.service.prepare_booking(self.session.patient_id, doctor_id, start_time, reason)
        details = {"Doctor": f"{b['doctor_name']} ({b['specialty']})",
                   "When": f"{b['weekday']}, {b['start_time']} - {b['end_time'][-5:]}",
                   "Reason": b["reason"]}
        if not self.confirm("Book appointment", details):
            return self._declined("booking")
        appt_id = self.service.commit_booking(b)
        return {"status": "booked", "appointment_id": appt_id, "doctor_name": b["doctor_name"],
                "specialty": b["specialty"], "start_time": b["start_time"], "end_time": b["end_time"],
                "clinic_address": self.service.settings.clinic_address}

    def _t_list_my_appointments(self) -> dict[str, Any]:
        return {"appointments": self.service.list_appointments(self.session.patient_id)}

    def _t_reschedule_appointment(self, appointment_id: int, new_start_time: str) -> dict[str, Any]:
        plan = self.service.prepare_reschedule(self.session.patient_id, appointment_id, new_start_time)
        details = {"Appointment ID": plan["appointment_id"],
                   "Doctor": f"{plan['doctor_name']} ({plan['specialty']})",
                   "From": plan["old_start_time"], "To": plan["new_start_time"]}
        if not self.confirm("Reschedule appointment", details):
            return self._declined("reschedule")
        self.service.commit_reschedule(self.session.patient_id, plan)
        return {"status": "rescheduled", "appointment_id": plan["appointment_id"],
                "doctor_name": plan["doctor_name"], "new_start_time": plan["new_start_time"]}

    def _t_cancel_appointment(self, appointment_id: int) -> dict[str, Any]:
        info = self.service.prepare_cancel(self.session.patient_id, appointment_id)
        details = {"Appointment ID": info["appointment_id"],
                   "Doctor": f"{info['doctor_name']} ({info['specialty']})", "When": info["start_time"]}
        if not self.confirm("Cancel appointment", details):
            return self._declined("cancellation")
        self.service.commit_cancel(self.session.patient_id, appointment_id)
        return {"status": "cancelled", "appointment_id": info["appointment_id"]}

    def _t_request_human_callback(self, summary: str, callback_phone: str | None = None) -> dict[str, Any]:
        if self.session.patient_id is None and not callback_phone:
            raise BookingError("Please ask the patient for a phone number to call back.")
        hid = self.service.create_handoff(self.session.session_id, self.session.patient_id, callback_phone, summary)
        return {"status": "callback_requested", "request_id": hid,
                "message": "Clinic staff will call back during working hours."}
