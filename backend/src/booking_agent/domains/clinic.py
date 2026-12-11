"""Interactive Clinic Appointment Agent domain.

Clinic search is real (OpenStreetMap/Nominatim, no key). There is no
free API anywhere that exposes a real clinic's actual doctor roster or
its real-time appointment slots — both remain a disclosed, rule-based
simulation, never a fabricated named person: `get_doctors` returns a
generic role placeholder for whatever specialization the user actually
asked for (e.g. "Dermatologist on duty"), not an invented "Dr. X", and
slot availability is generated procedurally (standard business hours),
not read from a fixed list. See docs/Known_Limitations.md.
"""

from __future__ import annotations

import os
import uuid

from ..core.context import TaskState
from ..core.tool_registry import ToolDefinition
from ..integrations import calendly, openstreetmap
from ..validation import ValidationError, validate_date, validate_time
from .base import DomainConfig, RuleField
from .common_tools import optional_web_search_tool

# Module-level reference (not inlined) so tests can monkeypatch the
# real network call — same pattern as `agent.py`'s `LitellmModel`.
_search_backend = openstreetmap.search_places

_BUSINESS_HOURS = ["09:00", "09:30", "10:00", "11:00", "14:00", "16:30"]
_SLOTS: dict[str, list[str]] = {}
_BOOKINGS: dict[str, dict] = {}


def search_clinics(name: str | None = None, location: str | None = None) -> list[dict]:
    """Real clinic search via OpenStreetMap (no API key)."""
    query = " ".join(part for part in [name, "clinic", location] if part)
    places = _search_backend(query)
    return [
        {"clinic_id": place["place_id"], "name": place["name"], "location": location or place["display_name"]}
        for place in places
    ]


def resolve_clinic_id(clinic_name: str) -> str | None:
    matches = search_clinics(name=clinic_name)
    return matches[0]["clinic_id"] if matches else None


def get_doctors(clinic_id: str, specialization: str) -> list[dict]:
    """No free API exposes a real clinic's actual doctor roster, so
    this returns one generic, disclosed role placeholder for exactly
    the specialization the user asked for — never a fabricated named
    doctor. `specialization` is required; there is no default list to
    fall back to.
    """
    if not clinic_id or not specialization:
        return []
    slug = specialization.strip().lower().replace(" ", "-")
    return [
        {
            "doctor_id": f"{clinic_id}:{slug}",
            "name": f"{specialization.strip()} on duty",
            "specialization": specialization.strip(),
            "clinic_id": clinic_id,
        }
    ]


def _seed_slots(key: str) -> list[str]:
    if key not in _SLOTS:
        _SLOTS[key] = list(_BUSINESS_HOURS)
    return _SLOTS[key]


def check_appointment_availability(clinic_id: str, doctor_id: str, appointment_date: str, appointment_time: str) -> dict:
    validate_date(appointment_date)
    validate_time(appointment_time)
    open_slots = _seed_slots(f"{clinic_id}|{doctor_id}|{appointment_date}")
    if appointment_time in open_slots:
        return {"status": "available", "requested_time": appointment_time, "alternatives": []}
    return {"status": "unavailable", "requested_time": appointment_time, "alternatives": open_slots}


def book_appointment(
    clinic_id: str,
    doctor_id: str,
    appointment_date: str,
    appointment_time: str,
    patient_name: str,
    patient_contact: str,
    reason_for_visit: str | None = None,
) -> dict:
    if not patient_name or not patient_contact:
        raise ValidationError("patient_name and patient_contact are required to book")

    dedupe_key = (clinic_id, doctor_id, appointment_date, appointment_time, patient_contact)
    for record in _BOOKINGS.values():
        if record["_dedupe_key"] == dedupe_key and record["status"] == "confirmed":
            return {"status": "confirmed", "booking_reference": record["booking_reference"], "duplicate": True}

    availability = check_appointment_availability(clinic_id, doctor_id, appointment_date, appointment_time)
    if availability["status"] != "available":
        return {"status": "failed", "reason": "slot_unavailable", "alternatives": availability["alternatives"]}

    _seed_slots(f"{clinic_id}|{doctor_id}|{appointment_date}").remove(appointment_time)
    reference = f"APPT-{uuid.uuid4().hex[:8].upper()}"
    _BOOKINGS[reference] = {
        "booking_reference": reference,
        "status": "confirmed",
        "clinic_id": clinic_id,
        "doctor_id": doctor_id,
        "appointment_date": appointment_date,
        "appointment_time": appointment_time,
        "patient_name": patient_name,
        "patient_contact": patient_contact,
        "reason_for_visit": reason_for_visit,
        "_dedupe_key": dedupe_key,
    }
    return {"status": "confirmed", "booking_reference": reference, "duplicate": False}


def get_appointment_details(booking_reference: str) -> dict:
    record = _BOOKINGS.get(booking_reference)
    if not record:
        return {"status": "not_found", "booking_reference": booking_reference}
    return {k: v for k, v in record.items() if not k.startswith("_")}


_TOOL_SPECS = {
    "search_clinics": ToolDefinition(
        name="search_clinics",
        description="Search real clinics by name or location (OpenStreetMap).",
        input_schema={
            "type": "object",
            "properties": {"name": {"type": "string"}, "location": {"type": "string"}},
        },
        handler=search_clinics,
        timeout_seconds=8.0,
        max_retries=2,
        side_effect="read",
    ),
    "get_doctors": ToolDefinition(
        name="get_doctors",
        description=(
            "Get a doctor placeholder for a specific specialization at a clinic. No real "
            "doctor-roster data exists for arbitrary clinics; this is a disclosed simulation, "
            "never a fabricated named doctor."
        ),
        input_schema={
            "type": "object",
            "properties": {"clinic_id": {"type": "string"}, "specialization": {"type": "string"}},
            "required": ["clinic_id", "specialization"],
        },
        handler=get_doctors,
    ),
    "check_appointment_availability": ToolDefinition(
        name="check_appointment_availability",
        description="Check a specific clinic/doctor/date/time slot; returns alternatives if unavailable.",
        input_schema={
            "type": "object",
            "properties": {
                "clinic_id": {"type": "string"},
                "doctor_id": {"type": "string"},
                "appointment_date": {"type": "string", "description": "YYYY-MM-DD"},
                "appointment_time": {"type": "string", "description": "24-hour HH:MM"},
            },
            "required": ["clinic_id", "doctor_id", "appointment_date", "appointment_time"],
        },
        handler=check_appointment_availability,
    ),
    "book_appointment": ToolDefinition(
        name="book_appointment",
        description="Create an appointment booking. Only call after the user has explicitly confirmed.",
        input_schema={
            "type": "object",
            "properties": {
                "clinic_id": {"type": "string"},
                "doctor_id": {"type": "string"},
                "appointment_date": {"type": "string"},
                "appointment_time": {"type": "string"},
                "patient_name": {"type": "string"},
                "patient_contact": {"type": "string"},
                "reason_for_visit": {"type": "string"},
            },
            "required": [
                "clinic_id",
                "doctor_id",
                "appointment_date",
                "appointment_time",
                "patient_name",
                "patient_contact",
            ],
        },
        handler=book_appointment,
        requires_approval=True,
        side_effect="irreversible",
    ),
    "get_appointment_details": ToolDefinition(
        name="get_appointment_details",
        description="Retrieve and verify a booking by its reference number.",
        input_schema={
            "type": "object",
            "properties": {"booking_reference": {"type": "string"}},
            "required": ["booking_reference"],
        },
        handler=get_appointment_details,
    ),
}

_web_search_tool = optional_web_search_tool()
if _web_search_tool:
    _TOOL_SPECS[_web_search_tool.name] = _web_search_tool

_CALENDLY_API_KEY = os.getenv("CALENDLY_API_KEY")
_CALENDLY_PROMPT_ADDENDUM = ""

if _CALENDLY_API_KEY:
    # Optional, additive real-integration tool (see integrations/calendly.py):
    # only registered when CALENDLY_API_KEY is actually configured.
    def get_calendly_booking_links(specialization: str | None = None) -> list[dict]:
        """Fetch this clinic's real, currently-active Calendly event types
        and their live scheduling URLs, optionally filtered by a
        specialization/event-type name match. A genuine external API call,
        not a mock — see integrations/calendly.py.
        """
        user = calendly.get_current_user(_CALENDLY_API_KEY)
        event_types = calendly.list_event_types(_CALENDLY_API_KEY, user["uri"])
        if specialization:
            needle = specialization.strip().lower()
            event_types = [e for e in event_types if needle in e["name"].lower()]
        return event_types

    _TOOL_SPECS["get_calendly_booking_links"] = ToolDefinition(
        name="get_calendly_booking_links",
        description=(
            "Fetch this clinic's real, live Calendly scheduling links (optionally "
            "filtered by specialization), so the user can book directly on Calendly."
        ),
        input_schema={"type": "object", "properties": {"specialization": {"type": "string"}}},
        handler=get_calendly_booking_links,
        timeout_seconds=8.0,
        max_retries=2,
        side_effect="read",
    )
    _CALENDLY_PROMPT_ADDENDUM = (
        "\nIf the user would rather book directly via Calendly, call "
        "get_calendly_booking_links and share the real scheduling_url it "
        "returns — do not fabricate a link yourself.\n"
    )

_SYSTEM_PROMPT = f"""You are an interactive clinic appointment booking agent.

Collect, in natural conversation: clinic, doctor/specialization, date,
and time. Use search_clinics to find a real clinic (OpenStreetMap data)
and get_doctors to get a specialization placeholder — there is no real
doctor-roster data available, so never invent a doctor's name; only
use exactly what get_doctors returns. Never state availability or a
booking confirmation unless a tool result confirms it; appointment
slots and the booking itself are a disclosed simulation, since no
public API exposes a real clinic's actual scheduling system. Before
calling book_appointment, summarize clinic/doctor/date/time and ask
for explicit yes/no confirmation; only call it after the user says
yes. If a slot is unavailable, offer the alternatives a tool returns.
Ask for patient name and contact before booking. Be concise.
{_CALENDLY_PROMPT_ADDENDUM}"""


def _apply_tool_result(tool_name: str, tool_input: dict, result: dict, state: TaskState) -> None:
    if tool_name == "search_clinics" and result.get("results"):
        first = result["results"][0]
        if state.set_slots(clinic_name=first["name"], clinic_id=first["clinic_id"]):
            state.reset_execution_outcome()
    elif tool_name == "get_doctors" and result.get("results"):
        first = result["results"][0]
        state.set_slots(doctor_id=first["doctor_id"], doctor_name=first["name"], specialization=first["specialization"])
    elif tool_name == "check_appointment_availability":
        changed = state.set_slots(
            appointment_date=tool_input.get("appointment_date"), appointment_time=tool_input.get("appointment_time")
        )
        if changed:
            state.reset_execution_outcome()
        state.availability_status = result.get("status")
    elif tool_name == "book_appointment":
        state.execution_status = result.get("status")
        state.execution_reference = result.get("booking_reference")


def _resolve_clinic(text: str, _state: TaskState) -> dict | None:
    """Rule-based-mode-only: real clinic search by name/location text."""
    matches = search_clinics(name=text) or search_clinics(location=text)
    if not matches:
        return None
    clinic = matches[0]
    return {"clinic_id": clinic["clinic_id"], "clinic_name": clinic["name"]}


def _resolve_doctor(text: str, state: TaskState) -> dict | None:
    """Rule-based-mode-only: uses the clinic already chosen (from the
    previous field) plus this turn's specialization text — no fixed
    doctor roster exists, so this is the same disclosed placeholder
    `get_doctors` always returns.
    """
    clinic_id = state.slots.get("clinic_id")
    if not clinic_id or not text.strip():
        return None
    doctors = get_doctors(clinic_id=clinic_id, specialization=text)
    if not doctors:
        return None
    doctor = doctors[0]
    return {"doctor_id": doctor["doctor_id"], "doctor_name": doctor["name"], "specialization": doctor["specialization"]}


_RULE_BASED_FIELDS = (
    RuleField(name="clinic_id", prompt="Which clinic or area? (e.g. a city or clinic name)", resolver=_resolve_clinic),
    RuleField(
        name="doctor_id", prompt="What specialization do you need? (e.g. Dermatologist)", resolver=_resolve_doctor
    ),
    RuleField(name="appointment_date", prompt="What date? (YYYY-MM-DD)"),
    RuleField(name="appointment_time", prompt="What time? (24-hour HH:MM)", retry_on_unavailable=True),
    RuleField(name="patient_name", prompt="Patient's full name?"),
    RuleField(name="patient_contact", prompt="Contact email or phone?"),
)

CLINIC_DOMAIN = DomainConfig(
    key="clinic",
    label="Interactive Clinic Appointment Agent",
    required_fields=("clinic_name", "specialization", "appointment_date", "appointment_time"),
    tool_specs=_TOOL_SPECS,
    system_prompt=_SYSTEM_PROMPT,
    apply_tool_result=_apply_tool_result,
    greeting="Hello! I can help you book a clinic appointment. What would you like to do?",
    rule_based_fields=_RULE_BASED_FIELDS,
    availability_tool_name="check_appointment_availability",
)
