"""Tools used by the Clinic agent."""
import uuid
from datetime import date

from langchain_core.tools import tool

from . import data


def _parse_date(s: str) -> date:
    try:
        return date.fromisoformat(s)
    except ValueError as e:
        raise ValueError(f"Invalid date '{s}'. Use YYYY-MM-DD.") from e


@tool
def list_doctors(specialty: str = "") -> list[dict]:
    """List clinic doctors. Optionally filter by specialty (e.g. 'Dentist', 'Dermatologist')."""
    docs = list(data.DOCTORS.values())
    if specialty:
        docs = [d for d in docs if specialty.lower() in d["specialty"].lower()]
    return docs


@tool
def check_availability(doctor_id: str, date: str) -> dict:
    """Return free appointment time slots for a doctor on a date (YYYY-MM-DD)."""
    if doctor_id not in data.DOCTORS:
        return {"error": f"Unknown doctor_id '{doctor_id}'."}
    d = _parse_date(date)
    if not data.clinic_open_on(d):
        return {"error": f"Clinic does not take bookings on {d} (closed Sundays, max "
                          f"{data.CLINIC_DAYS_AHEAD} days ahead, no past dates)."}
    taken = data.booked_slots(doctor_id, d)
    return {"doctor_id": doctor_id, "date": d.isoformat(),
            "free_slots": [t for t in data.SLOT_TIMES if t not in taken]}


@tool
def book_appointment(doctor_id: str, date: str, time: str, patient_name: str,
                     patient_phone: str, reason: str = "") -> dict:
    """Book a clinic appointment. Requires doctor_id, date (YYYY-MM-DD), time (HH:MM),
    patient name and phone. Always check availability first."""
    if doctor_id not in data.DOCTORS:
        return {"error": f"Unknown doctor_id '{doctor_id}'."}
    d = _parse_date(date)
    if not data.clinic_open_on(d):
        return {"error": f"Clinic does not take bookings on {d}."}
    if time not in data.SLOT_TIMES or time in data.booked_slots(doctor_id, d):
        return {"error": f"Slot {time} on {d} is not available."}
    appt_id = "APT-" + uuid.uuid4().hex[:6].upper()
    doc = data.DOCTORS[doctor_id]
    data.APPOINTMENTS[appt_id] = {
        "appointment_id": appt_id, "doctor_id": doctor_id, "doctor_name": doc["name"],
        "specialty": doc["specialty"], "date": d.isoformat(), "time": time,
        "patient_name": patient_name, "patient_phone": patient_phone,
        "reason": reason, "fee": doc["fee"], "status": "BOOKED",
    }
    return data.APPOINTMENTS[appt_id]


@tool
def list_my_appointments(patient_phone: str) -> list[dict]:
    """List all appointments for a patient by phone number."""
    return [a for a in data.APPOINTMENTS.values() if a["patient_phone"] == patient_phone]


@tool
def cancel_appointment(appointment_id: str) -> dict:
    """Cancel an existing appointment by its ID (e.g. APT-1A2B3C)."""
    appt = data.APPOINTMENTS.get(appointment_id)
    if not appt:
        return {"error": f"Appointment '{appointment_id}' not found."}
    appt["status"] = "CANCELLED"
    return appt


CLINIC_TOOLS = [list_doctors, check_availability, book_appointment,
                list_my_appointments, cancel_appointment]
