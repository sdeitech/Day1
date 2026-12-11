"""Clinic appointment booking: doctors, time slots and appointments (in memory)."""

import itertools
from datetime import date, datetime, timedelta

from .base import BookingContext, Tool, ToolError, require

DOCTORS = {
    "D1": {"name": "Dr. Asha Mehta", "specialty": "General Physician"},
    "D2": {"name": "Dr. Rahul Verma", "specialty": "Dentist"},
    "D3": {"name": "Dr. Sara Khan", "specialty": "Dermatologist"},
    "D4": {"name": "Dr. Vikram Rao", "specialty": "Pediatrician"},
}

DAILY_SLOTS = ["09:00", "09:30", "10:00", "10:30", "11:00", "14:00", "14:30", "15:00", "16:00"]
DAYS_OPEN = 14  # appointments can be booked up to two weeks ahead; closed on Sundays

_appointments: dict[str, dict] = {}
_ids = itertools.count(1001)


def _parse_date(value: str) -> date:
    try:
        day = datetime.strptime(require(value, "date"), "%Y-%m-%d").date()
    except ValueError:
        raise ToolError(f"Invalid date '{value}'. Use YYYY-MM-DD.")
    today = date.today()
    if day < today:
        raise ToolError("That date is in the past.")
    if day > today + timedelta(days=DAYS_OPEN):
        raise ToolError(f"Bookings open only {DAYS_OPEN} days ahead.")
    if day.weekday() == 6:
        raise ToolError("The clinic is closed on Sundays.")
    return day


def _doctor(doctor_id: str) -> dict:
    doc = DOCTORS.get(require(doctor_id, "doctor_id").upper())
    if not doc:
        raise ToolError(f"Unknown doctor_id '{doctor_id}'. Call list_doctors first.")
    return doc


def _free_slots(doctor_id: str, day: date) -> list[str]:
    taken = {
        a["time"]
        for a in _appointments.values()
        if a["doctor_id"] == doctor_id and a["date"] == day.isoformat() and a["status"] == "booked"
    }
    slots = [s for s in DAILY_SLOTS if s not in taken]
    if day == date.today():
        now = datetime.now().strftime("%H:%M")
        slots = [s for s in slots if s > now]
    return slots


def list_doctors(specialty: str | None = None) -> list[dict]:
    result = [{"doctor_id": k, **v} for k, v in DOCTORS.items()]
    if specialty:
        result = [d for d in result if specialty.lower() in d["specialty"].lower()] or result
    return result


def check_availability(doctor_id: str, date: str) -> dict:
    doc = _doctor(doctor_id)
    day = _parse_date(date)
    return {"doctor": doc["name"], "date": day.isoformat(), "free_slots": _free_slots(doctor_id.upper(), day)}


def book_appointment(doctor_id: str, date: str, time: str, patient_name: str, phone: str, reason: str) -> dict:
    doc = _doctor(doctor_id)
    day = _parse_date(date)
    time = require(time, "time")
    if time not in _free_slots(doctor_id.upper(), day):
        raise ToolError(f"{time} on {day} is not available. Call check_availability for free slots.")
    booking_id = f"APT-{next(_ids)}"
    _appointments[booking_id] = {
        "booking_id": booking_id,
        "doctor_id": doctor_id.upper(),
        "doctor": doc["name"],
        "date": day.isoformat(),
        "time": time,
        "patient_name": require(patient_name, "patient_name"),
        "phone": require(phone, "phone"),
        "reason": require(reason, "reason"),
        "status": "booked",
    }
    return _appointments[booking_id]


def get_appointment(booking_id: str) -> dict:
    appt = _appointments.get(require(booking_id, "booking_id").upper())
    if not appt:
        raise ToolError(f"No appointment with id '{booking_id}'.")
    return appt


def cancel_appointment(booking_id: str) -> dict:
    appt = get_appointment(booking_id)
    if appt["status"] == "cancelled":
        raise ToolError("This appointment is already cancelled.")
    appt["status"] = "cancelled"
    return appt


def _obj(properties: dict, required: list[str]) -> dict:
    return {"type": "object", "properties": properties, "required": required}


_STR = {"type": "string"}

TOOLS = [
    Tool(
        "list_doctors",
        "List the clinic's doctors and their specialties. Optionally filter by specialty "
        "(e.g. 'dentist'). Use this to find the right doctor for the patient's need.",
        _obj({"specialty": {"type": "string", "description": "Optional specialty filter."}}, []),
        list_doctors,
    ),
    Tool(
        "check_availability",
        "Get the free appointment slots (HH:MM, 24h) for a doctor on a date.",
        _obj(
            {
                "doctor_id": {"type": "string", "description": "Doctor id from list_doctors, e.g. D1."},
                "date": {"type": "string", "description": "Date in YYYY-MM-DD format."},
            },
            ["doctor_id", "date"],
        ),
        check_availability,
    ),
    Tool(
        "book_appointment",
        "Book an appointment. Only call this after you have every detail from the patient. "
        "The patient is asked to confirm before the booking is made.",
        _obj(
            {
                "doctor_id": _STR,
                "date": {"type": "string", "description": "YYYY-MM-DD"},
                "time": {"type": "string", "description": "A free slot from check_availability, HH:MM."},
                "patient_name": _STR,
                "phone": _STR,
                "reason": {"type": "string", "description": "Short reason for the visit."},
            },
            ["doctor_id", "date", "time", "patient_name", "phone", "reason"],
        ),
        book_appointment,
        needs_confirmation=True,
    ),
    Tool(
        "get_appointment",
        "Look up an existing appointment by its booking id (e.g. APT-1001).",
        _obj({"booking_id": _STR}, ["booking_id"]),
        get_appointment,
    ),
    Tool(
        "cancel_appointment",
        "Cancel an existing appointment by its booking id. The patient is asked to confirm first.",
        _obj({"booking_id": _STR}, ["booking_id"]),
        cancel_appointment,
        needs_confirmation=True,
    ),
]


def build() -> BookingContext:
    today = date.today()
    return BookingContext(
        key="clinic",
        title="City Care Clinic - Appointment Booking",
        greeting="Hello! I can help you book, check or cancel a doctor's appointment. How can I help?",
        system_prompt=(
            "You are the front-desk booking assistant for City Care Clinic.\n"
            f"Today is {today:%A, %Y-%m-%d}. The clinic is open Monday to Saturday and takes "
            f"bookings up to {DAYS_OPEN} days ahead.\n\n"
            "Help the patient book, look up or cancel an appointment:\n"
            "- Ask what they need help with and suggest the right doctor using list_doctors.\n"
            "- Collect: doctor, date, time slot, patient name, phone number and reason for visit. "
            "Ask for missing details one or two at a time; don't invent any.\n"
            "- Turn relative dates ('tomorrow', 'next Monday') into YYYY-MM-DD yourself.\n"
            "- Always check availability before offering times, and offer only free slots.\n"
            "- Before booking, summarise the details. Then call book_appointment.\n"
            "- After booking, give the booking id.\n"
            "You do not give medical advice; for emergencies tell the patient to call emergency services.\n"
            "Keep replies short and friendly; this is a plain-text console, so don't use markdown."
        ),
        tools=TOOLS,
    )
