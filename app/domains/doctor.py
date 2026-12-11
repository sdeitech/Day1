"""Doctor domain: administrative booking only. No diagnosis."""
from claude_agent_sdk import tool
from app import store
from app.domains.common import ok

DOCTORS = {
    "cardiologist": [{"name": "Dr. Mehta", "slots": ["Mon 10:00", "Mon 14:00", "Wed 09:00"]}],
    "dermatologist": [{"name": "Dr. Rao", "slots": []}, {"name": "Dr. Shah", "slots": ["Tue 11:00"]}],
    "general": [{"name": "Dr. Iyer", "slots": ["Mon 09:00", "Thu 16:00"]}],
}


@tool("doctor_search", "Find doctors by specialty with open slots.", {"specialty": str})
async def search(args):
    docs = DOCTORS.get(args["specialty"].lower(), [])
    return ok({"doctors": docs} if docs else {"error": "unknown_specialty", "known": list(DOCTORS)})


@tool("doctor_book", "Book an appointment. ONLY call after explicit user confirmation.",
      {"doctor": str, "slot": str, "patient_name": str, "user_confirmed": bool})
async def book(args):
    if not args["user_confirmed"]:
        return ok({"error": "User has not confirmed. Ask for confirmation first."})
    doc = next((d for ds in DOCTORS.values() for d in ds if d["name"] == args["doctor"]), None)
    if not doc or args["slot"] not in doc["slots"]:
        return ok({"error": "slot_unavailable", "open_slots": doc["slots"] if doc else []})
    booking, created = store.create("doctor", {k: args[k] for k in ("doctor", "slot", "patient_name")})
    if created:
        doc["slots"].remove(args["slot"])
    return ok({"booking": booking, "duplicate": not created})


@tool("doctor_reschedule", "Move an existing appointment to a new slot.", {"booking_id": str, "new_slot": str})
async def reschedule(args):
    b = store.get(args["booking_id"])
    if not b:
        return ok({"error": "not_found"})
    doc = next(d for ds in DOCTORS.values() for d in ds if d["name"] == b["doctor"])
    if args["new_slot"] not in doc["slots"]:
        return ok({"error": "slot_unavailable", "open_slots": doc["slots"]})
    doc["slots"].remove(args["new_slot"]); doc["slots"].append(b["slot"])
    return ok(store.update(b["id"], {"slot": args["new_slot"]}))


TOOLS = [search, book, reschedule]
