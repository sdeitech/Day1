"""Domain: clinic appointments."""
from datetime import date, datetime, timedelta

import store
from domains.base import Domain, Tool, params, parse_date

# ---- mock data -------------------------------------------------------------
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


# ---- helpers ---------------------------------------------------------------
def _doctor(doctor_id: str) -> dict:
    for doc in DOCTORS:
        if doc["id"].lower() == str(doctor_id).strip().lower():
            return doc
    raise ValueError(f"No doctor with id '{doctor_id}'. Call list_doctors to get valid ids.")


def _free_slots(doc: dict, day: date) -> list[str]:
    if day.strftime("%a") not in doc["days"]:
        return []
    taken = {r["time"] for r in store.list_records(
        "clinic", doctor_id=doc["id"], date=day.isoformat(), status="confirmed")}
    now = datetime.now().strftime("%H:%M")
    return [s for s in doc["slots"] if s not in taken and (day > date.today() or s > now)]


# ---- tools (plain Python functions) -----------------------------------------
def list_doctors(specialty: str = "") -> list[dict]:
    docs = [d for d in DOCTORS if specialty.lower() in d["specialty"].lower()] or DOCTORS
    return [{"id": d["id"], "name": d["name"], "specialty": d["specialty"],
             "works_on": d["days"], "fee_inr": d["fee_inr"]} for d in docs]


def check_availability(doctor_id: str, date: str) -> dict:
    doc, day = _doctor(doctor_id), parse_date(date)
    slots = _free_slots(doc, day)
    result = {"doctor": doc["name"], "date": day.isoformat(), "weekday": day.strftime("%A"), "free_slots": slots}
    if not slots:
        # help the agent recover: suggest the next days that do have slots
        upcoming = (day + timedelta(days=i) for i in range(1, 15))
        result["next_available_dates"] = [d.isoformat() for d in upcoming if _free_slots(doc, d)][:3]
    return result


def book_appointment(doctor_id: str, date: str, time: str, patient_name: str, phone: str, reason: str = "") -> dict:
    doc, day = _doctor(doctor_id), parse_date(date)
    time = time.strip()
    if day.strftime("%a") not in doc["days"]:
        raise ValueError(f"{doc['name']} does not work on {day.strftime('%A')} ({day.isoformat()}). "
                         f"Works on: {', '.join(doc['days'])}. Use check_availability for another date.")
    if time not in _free_slots(doc, day):
        raise ValueError(f"{time} on {day.isoformat()} is not free. Free slots: {_free_slots(doc, day) or 'none'}.")
    record = store.add("clinic", "APT", {
        "doctor_id": doc["id"], "doctor": doc["name"], "date": day.isoformat(), "time": time,
        "patient_name": patient_name, "phone": phone, "reason": reason, "fee_inr": doc["fee_inr"],
    })
    return {"booked": True, "appointment": record}


def get_appointment(appointment_id: str) -> dict:
    record = store.get(appointment_id)
    if not record or record["domain"] != "clinic":
        raise ValueError(f"No appointment with id '{appointment_id}'.")
    return record


def cancel_appointment(appointment_id: str) -> dict:
    record = get_appointment(appointment_id)
    if record["status"] == "cancelled":
        return {"cancelled": False, "message": "Already cancelled."}
    return {"cancelled": True, "appointment": store.update(appointment_id, status="cancelled")}


# ---- the domain the agent loads ----------------------------------------------
DOMAIN = Domain(
    key="clinic",
    name="CareWell Clinic",
    icon="🏥",
    welcome="Hi! I'm the CareWell Clinic assistant. I can find a doctor, check open slots, "
            "and book, look up or cancel appointments. How can I help?",
    instructions="""You are the appointment assistant for CareWell Clinic.
- If the patient describes a health problem, suggest a suitable specialty and call list_doctors.
- To book you need: doctor, date, time, patient name and phone number. Ask for whatever is missing.
- Always call check_availability before offering times.
- Before calling book_appointment, show a short summary (doctor, date, time, name, phone, fee) and ask the patient to confirm. Only book after they say yes.
- After booking, tell them the appointment id.
- Do not give medical advice. For emergencies, tell them to call 112 immediately.""",
    tools=[
        Tool("list_doctors", "List the clinic's doctors with specialty, working days and fee.",
             params(specialty={"type": "string", "description": "Optional filter, e.g. 'Dentist'. Empty for all."}),
             list_doctors),
        Tool("check_availability", "Get a doctor's free time slots on a date.",
             params(["doctor_id", "date"],
                    doctor_id={"type": "string", "description": "Doctor id like 'D1'."},
                    date={"type": "string", "description": "YYYY-MM-DD"}),
             check_availability),
        Tool("book_appointment", "Book an appointment. Only call after the patient confirmed the summary.",
             params(["doctor_id", "date", "time", "patient_name", "phone"],
                    doctor_id={"type": "string"},
                    date={"type": "string", "description": "YYYY-MM-DD"},
                    time={"type": "string", "description": "HH:MM, one of the free slots"},
                    patient_name={"type": "string"},
                    phone={"type": "string"},
                    reason={"type": "string", "description": "Optional reason for the visit"}),
             book_appointment),
        Tool("get_appointment", "Look up an appointment by id.",
             params(["appointment_id"], appointment_id={"type": "string", "description": "e.g. APT-0001"}),
             get_appointment),
        Tool("cancel_appointment", "Cancel an appointment by id. Confirm with the patient first.",
             params(["appointment_id"], appointment_id={"type": "string"}),
             cancel_appointment),
    ],
)
