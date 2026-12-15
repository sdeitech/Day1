"""Clinic tools: plain Python functions. agent_setup.py wraps them with
@function_tool so the LLM can call them. Docstrings are what the LLM reads
to decide when and how to call each tool, so keep them precise."""
from datetime import datetime, timedelta

from .db import get_conn
from .validators import check_phone, parse_date

SLOT_MINUTES = 30


def list_doctors(specialty: str = "") -> str:
    """List the clinic's doctors with specialty, working days, hours and fee.

    Args:
        specialty: Optional filter, e.g. "Dentist". Leave empty to list all.
    """
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM doctors WHERE specialty LIKE ? ORDER BY id", (f"%{specialty}%",)
        ).fetchall()
    if not rows:
        return f"No doctor found for specialty '{specialty}'."
    return "\n".join(
        f"[{r['id']}] {r['name']} - {r['specialty']} | {r['work_days']} "
        f"{r['start_hour']:02d}:00-{r['end_hour']:02d}:00 | fee Rs.{r['fee']}"
        for r in rows
    )


def _free_slots(conn, doctor, day) -> list[str]:
    if day.strftime("%a") not in doctor["work_days"].split(","):
        return []
    booked = {
        r["time"]
        for r in conn.execute(
            "SELECT time FROM appointments WHERE doctor_id=? AND date=? AND status='BOOKED'",
            (doctor["id"], day.isoformat()),
        )
    }
    slots, t = [], datetime.combine(day, datetime.min.time()).replace(hour=doctor["start_hour"])
    end = t.replace(hour=doctor["end_hour"])
    now = datetime.now()
    while t < end:
        hhmm = t.strftime("%H:%M")
        if hhmm not in booked and t > now:
            slots.append(hhmm)
        t += timedelta(minutes=SLOT_MINUTES)
    return slots


def check_availability(doctor_id: int, date: str) -> str:
    """Return the free 30-minute slots for a doctor on a date.

    Args:
        doctor_id: Doctor id from list_doctors.
        date: Date in YYYY-MM-DD format.
    """
    day = parse_date(date)
    if isinstance(day, str):
        return day
    with get_conn() as conn:
        doc = conn.execute("SELECT * FROM doctors WHERE id=?", (doctor_id,)).fetchone()
        if not doc:
            return f"ERROR: no doctor with id {doctor_id}."
        slots = _free_slots(conn, doc, day)
    if not slots:
        return (f"{doc['name']} has no free slots on {day} ({day.strftime('%A')}). "
                f"Works on: {doc['work_days']}.")
    return f"Free slots for {doc['name']} on {day} ({day.strftime('%A')}): {', '.join(slots)}"


def book_appointment(doctor_id: int, date: str, time: str, patient_name: str,
                     phone: str, reason: str = "") -> str:
    """Book a clinic appointment. Call ONLY after the user confirmed all details.

    Args:
        doctor_id: Doctor id from list_doctors.
        date: Date in YYYY-MM-DD format.
        time: Slot start time in HH:MM (24h), must be one of the free slots.
        patient_name: Full name of the patient.
        phone: Patient's contact number.
        reason: Short reason for the visit (optional).
    """
    day = parse_date(date)
    if isinstance(day, str):
        return day
    if err := check_phone(phone):
        return err
    if not patient_name.strip():
        return "ERROR: patient name is missing."
    with get_conn() as conn:
        doc = conn.execute("SELECT * FROM doctors WHERE id=?", (doctor_id,)).fetchone()
        if not doc:
            return f"ERROR: no doctor with id {doctor_id}."
        if time not in _free_slots(conn, doc, day):
            return f"ERROR: {time} on {day} is not free for {doc['name']}. Check availability again."
        cur = conn.execute(
            "INSERT INTO appointments (doctor_id, patient_name, phone, date, time, reason) "
            "VALUES (?,?,?,?,?,?)",
            (doctor_id, patient_name.strip(), phone, day.isoformat(), time, reason),
        )
    return (f"BOOKED. Appointment id APT-{cur.lastrowid}: {patient_name} with {doc['name']} "
            f"on {day} at {time}. Fee Rs.{doc['fee']} payable at the clinic.")


def find_appointments(phone: str) -> str:
    """Find a patient's upcoming appointments by phone number.

    Args:
        phone: The phone number used when booking.
    """
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT a.*, d.name AS doctor FROM appointments a JOIN doctors d ON d.id=a.doctor_id "
            "WHERE a.phone=? AND a.status='BOOKED' ORDER BY a.date, a.time", (phone,)
        ).fetchall()
    if not rows:
        return f"No active appointments for phone {phone}."
    return "\n".join(f"APT-{r['id']}: {r['patient_name']} with {r['doctor']} on {r['date']} at {r['time']}"
                     for r in rows)


def cancel_appointment(appointment_id: int) -> str:
    """Cancel an appointment. Call ONLY after the user confirmed the cancellation.

    Args:
        appointment_id: Number part of the id, e.g. 7 for APT-7.
    """
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE appointments SET status='CANCELLED' WHERE id=? AND status='BOOKED'", (appointment_id,)
        )
    return f"CANCELLED APT-{appointment_id}." if cur.rowcount else f"ERROR: no active appointment APT-{appointment_id}."


CLINIC_TOOLS = [list_doctors, check_availability, book_appointment, find_appointments, cancel_appointment]
