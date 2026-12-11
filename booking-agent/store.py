"""Booking data and rules. Plain Python, no AI here.

The agent can only change bookings through these functions, so the rules
(opening hours, no double booking, no past dates) are always enforced.
Bookings are saved to bookings.json next to this file.
"""
import json
import uuid
from datetime import date, datetime, time, timedelta
from pathlib import Path

DATA_FILE = Path(__file__).with_name("bookings.json")

DOCTORS = {
    "D1": {"name": "Dr. Meera Rao", "specialty": "general physician"},
    "D2": {"name": "Dr. Arjun Mehta", "specialty": "dentist"},
    "D3": {"name": "Dr. Sara Khan", "specialty": "dermatologist"},
}
OPEN, CLOSE = time(9, 0), time(17, 0)
SLOT_MINUTES = 30
BOOKING_WINDOW_DAYS = 30


class BookingError(ValueError):
    """A request that breaks a booking rule. The message is shown to the user."""


def _load() -> dict:
    if DATA_FILE.exists():
        return json.loads(DATA_FILE.read_text())
    return {}


def _save(bookings: dict) -> None:
    DATA_FILE.write_text(json.dumps(bookings, indent=2))


def _all_slots() -> list[str]:
    slots, t = [], datetime.combine(date.today(), OPEN)
    end = datetime.combine(date.today(), CLOSE)
    while t < end:
        slots.append(t.strftime("%H:%M"))
        t += timedelta(minutes=SLOT_MINUTES)
    return slots


def _check_doctor(doctor_id: str) -> None:
    if doctor_id not in DOCTORS:
        raise BookingError(f"Unknown doctor '{doctor_id}'. Valid ids: {', '.join(DOCTORS)}.")


def _check_date(day: str, now: datetime | None = None) -> date:
    try:
        d = date.fromisoformat(day)
    except ValueError:
        raise BookingError(f"'{day}' is not a date in YYYY-MM-DD format.")
    today = (now or datetime.now()).date()
    if d < today:
        raise BookingError(f"{day} is in the past.")
    if d > today + timedelta(days=BOOKING_WINDOW_DAYS):
        raise BookingError(f"Bookings open only {BOOKING_WINDOW_DAYS} days ahead.")
    if d.weekday() >= 5:
        raise BookingError(f"{day} is a {d:%A}. The clinic is open Monday to Friday.")
    return d


def _check_slot(day: str, slot: str, now: datetime | None = None) -> None:
    d = _check_date(day, now)
    if slot not in _all_slots():
        raise BookingError(
            f"'{slot}' is not a valid slot. Slots are every {SLOT_MINUTES} min "
            f"from {OPEN:%H:%M} to {CLOSE:%H:%M}, e.g. 09:00, 09:30."
        )
    now = now or datetime.now()
    if d == now.date() and slot <= now.strftime("%H:%M"):
        raise BookingError(f"{slot} today has already passed.")


def _taken(bookings: dict, doctor_id: str, day: str, exclude_id: str | None = None) -> set[str]:
    return {
        b["time"] for bid, b in bookings.items()
        if b["doctor_id"] == doctor_id and b["date"] == day and bid != exclude_id
    }


def list_doctors() -> list[dict]:
    return [{"id": k, **v} for k, v in DOCTORS.items()]


def free_slots(doctor_id: str, day: str, now: datetime | None = None) -> list[str]:
    _check_doctor(doctor_id)
    _check_date(day, now)
    now = now or datetime.now()
    taken = _taken(_load(), doctor_id, day)
    slots = [s for s in _all_slots() if s not in taken]
    if day == now.date().isoformat():
        slots = [s for s in slots if s > now.strftime("%H:%M")]
    return slots


def book(doctor_id: str, day: str, slot: str, patient_name: str, phone: str,
         now: datetime | None = None) -> dict:
    _check_doctor(doctor_id)
    _check_slot(day, slot, now)
    if not patient_name.strip():
        raise BookingError("Patient name is required.")
    digits = "".join(c for c in phone if c.isdigit())
    if len(digits) < 10:
        raise BookingError("Phone number needs at least 10 digits.")
    bookings = _load()
    if slot in _taken(bookings, doctor_id, day):
        raise BookingError(f"{DOCTORS[doctor_id]['name']} is already booked at {slot} on {day}.")
    booking_id = uuid.uuid4().hex[:6].upper()
    bookings[booking_id] = {
        "doctor_id": doctor_id, "date": day, "time": slot,
        "patient_name": patient_name.strip(), "phone": digits,
    }
    _save(bookings)
    return {"booking_id": booking_id, **bookings[booking_id], "doctor": DOCTORS[doctor_id]["name"]}


def find_bookings(phone: str) -> list[dict]:
    digits = "".join(c for c in phone if c.isdigit())
    return [
        {"booking_id": bid, **b, "doctor": DOCTORS[b["doctor_id"]]["name"]}
        for bid, b in sorted(_load().items(), key=lambda kv: (kv[1]["date"], kv[1]["time"]))
        if b["phone"] == digits
    ]


def cancel(booking_id: str) -> dict:
    bookings = _load()
    b = bookings.pop(booking_id.upper(), None)
    if b is None:
        raise BookingError(f"No booking with id '{booking_id}'.")
    _save(bookings)
    return {"cancelled": booking_id.upper(), **b}


def reschedule(booking_id: str, day: str, slot: str, now: datetime | None = None) -> dict:
    bookings = _load()
    bid = booking_id.upper()
    if bid not in bookings:
        raise BookingError(f"No booking with id '{booking_id}'.")
    b = bookings[bid]
    _check_slot(day, slot, now)
    if slot in _taken(bookings, b["doctor_id"], day, exclude_id=bid):
        raise BookingError(f"{DOCTORS[b['doctor_id']]['name']} is already booked at {slot} on {day}.")
    b["date"], b["time"] = day, slot
    _save(bookings)
    return {"booking_id": bid, **b, "doctor": DOCTORS[b["doctor_id"]]["name"]}
