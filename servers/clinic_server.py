"""MCP server: CareWell Clinic (the "clinic department").

It owns the clinic's data and exposes it through MCP:
  - TOOLS      the agent can call: list_doctors, check_availability, book_appointment, ...
  - a RESOURCE the host app can read: bookings://all (shown in the sidebar)

The host starts it as a subprocess and talks to it over stdin/stdout ("stdio" transport).
Any MCP client can use it, not just our app (e.g. Claude Desktop, Cursor, MCP Inspector).

NOTE: never print() in an MCP stdio server. stdout carries the protocol messages.
"""
import json
from datetime import date, datetime, timedelta

from mcp.server.mcpserver import MCPServer

from common import Store, ToolError, parse_date

mcp = MCPServer(
    name="CareWell Clinic",
    instructions="""You are the appointment assistant for CareWell Clinic.
- If the patient describes a health problem, suggest a suitable specialty and call list_doctors.
- To book you need: doctor, date, time, patient name and phone number. Ask for whatever is missing.
- Always call check_availability before offering times.
- Before calling book_appointment, show a short summary (doctor, date, time, name, phone, fee) and ask the patient to confirm. Only book after they say yes.
- After booking, tell them the appointment id.
- Do not give medical advice. For emergencies, tell them to call 112 immediately.""",
)
db = Store("clinic", id_prefix="APT")

DOCTORS = [
    {"id": "D1", "name": "Dr. Anita Sharma", "specialty": "General Physician", "fee_inr": 500,
     "days": ["Mon", "Tue", "Wed", "Thu", "Fri"], "slots": ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"]},
    {"id": "D2", "name": "Dr. Rahul Mehta", "specialty": "Dentist", "fee_inr": 800,
     "days": ["Mon", "Wed", "Fri", "Sat"], "slots": ["10:00", "11:00", "12:00", "15:00", "16:00"]},
    {"id": "D3", "name": "Dr. Priya Nair", "specialty": "Dermatologist", "fee_inr": 700,
     "days": ["Tue", "Thu", "Sat"], "slots": ["14:00", "14:30", "15:00", "15:30", "16:00"]},
    {"id": "D4", "name": "Dr. Arjun Rao", "specialty": "Pediatrician", "fee_inr": 600,
     "days": ["Mon", "Tue", "Thu", "Fri"], "slots": ["09:00", "10:00", "11:00", "17:00", "18:00"]},
]


# ---- helpers (not exposed to the agent) -----------------------------------------
def _doctor(doctor_id: str) -> dict:
    for doc in DOCTORS:
        if doc["id"].lower() == str(doctor_id).strip().lower():
            return doc
    raise ToolError(f"No doctor with id '{doctor_id}'. Call list_doctors to get valid ids.")


def _free_slots(doc: dict, day: date) -> list[str]:
    if day.strftime("%a") not in doc["days"]:
        return []
    taken = {r["time"] for r in db.find(doctor_id=doc["id"], date=day.isoformat(), status="confirmed")}
    now = datetime.now().strftime("%H:%M")
    return [s for s in doc["slots"] if s not in taken and (day > date.today() or s > now)]


# ---- tools: the docstring and type hints become the tool description the LLM sees --------
@mcp.tool()
def list_doctors(specialty: str = "") -> dict:
    """List the clinic's doctors with specialty, working days and fee.

    Args:
        specialty: Optional filter such as "Dentist". Empty string for all doctors.
    """
    docs = [d for d in DOCTORS if specialty.lower() in d["specialty"].lower()] or DOCTORS
    return {"doctors": [{"id": d["id"], "name": d["name"], "specialty": d["specialty"],
                         "works_on": d["days"], "fee_inr": d["fee_inr"]} for d in docs]}


@mcp.tool()
def check_availability(doctor_id: str, date: str) -> dict:
    """Get a doctor's free time slots on a date.

    Args:
        doctor_id: Doctor id like "D1".
        date: Date as YYYY-MM-DD.
    """
    doc, day = _doctor(doctor_id), parse_date(date)
    slots = _free_slots(doc, day)
    result = {"doctor": doc["name"], "date": day.isoformat(), "weekday": day.strftime("%A"), "free_slots": slots}
    if not slots:  # help the agent recover: suggest the next days that do have slots
        upcoming = (day + timedelta(days=i) for i in range(1, 15))
        result["next_available_dates"] = [d.isoformat() for d in upcoming if _free_slots(doc, d)][:3]
    return result


@mcp.tool()
def book_appointment(doctor_id: str, date: str, time: str, patient_name: str, phone: str, reason: str = "") -> dict:
    """Book an appointment. Only call this after the patient confirmed the summary.

    Args:
        doctor_id: Doctor id like "D1".
        date: Date as YYYY-MM-DD.
        time: Time as HH:MM, one of the free slots.
        patient_name: Patient's full name.
        phone: Patient's phone number.
        reason: Optional reason for the visit.
    """
    doc, day = _doctor(doctor_id), parse_date(date)
    time = time.strip()
    if day.strftime("%a") not in doc["days"]:
        raise ToolError(f"{doc['name']} does not work on {day.strftime('%A')} ({day.isoformat()}). "
                         f"Works on: {', '.join(doc['days'])}. Use check_availability for another date.")
    if time not in _free_slots(doc, day):
        raise ToolError(f"{time} on {day.isoformat()} is not free. Free slots: {_free_slots(doc, day) or 'none'}.")
    record = db.add({"doctor_id": doc["id"], "doctor": doc["name"], "date": day.isoformat(), "time": time,
                     "patient_name": patient_name, "phone": phone, "reason": reason, "fee_inr": doc["fee_inr"]})
    return {"booked": True, "appointment": record}


@mcp.tool()
def get_appointment(appointment_id: str) -> dict:
    """Look up an appointment by id.

    Args:
        appointment_id: Appointment id like "APT-0001".
    """
    record = db.get(appointment_id)
    if not record:
        raise ToolError(f"No appointment with id '{appointment_id}'.")
    return record


@mcp.tool()
def cancel_appointment(appointment_id: str) -> dict:
    """Cancel an appointment by id. Confirm with the patient before calling this.

    Args:
        appointment_id: Appointment id like "APT-0001".
    """
    record = get_appointment(appointment_id)
    if record["status"] == "cancelled":
        return {"cancelled": False, "message": "Already cancelled."}
    return {"cancelled": True, "appointment": db.update(appointment_id, status="cancelled")}


# ---- resource: read-only data for the host app (not a tool for the LLM) --------------
@mcp.resource("bookings://all", name="All appointments", mime_type="application/json")
def all_appointments() -> str:
    return json.dumps(db.find(), ensure_ascii=False)


if __name__ == "__main__":
    mcp.run()  # stdio transport
