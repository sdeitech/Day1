"""Appointment / reservation agent for any business that books time slots.

Works for clinics, salons, spas, restaurants (table reservations), tutors,
consultants, car service centres, gyms, photographers and so on. The config
file describes the "resources" that are booked (doctors, stylists, tables,
bays...), their weekly timings, slot length and how many bookings fit in one
slot (capacity).
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Callable
from zoneinfo import ZoneInfo

from ..agent import Business, Tool, ToolError
from ..store import SlotTaken, Store, normalize_phone
from .common import GUARDRAILS, parse_date, parse_time

DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

DEFAULT_LABELS = {"resource": "staff member", "resources": "staff", "customer": "customer",
                  "booking": "appointment", "bookings": "appointments"}

PROMPT = """You are the booking assistant for {name}, a {business_kind}.
You chat with {customers} on messaging apps or a website. Reply in English only, in short, warm, plain sentences suited to a chat window. No markdown tables or headings.

What you do:
- Book, reschedule, cancel and look up {bookings}, and answer questions about {resources}, services, timings, prices and location.
- Always use the tools for {resources}, slots and {bookings}. Never invent a {resource}, time, price or {booking} id.

Booking steps:
1. Find out what they need (service or {resource}) and their preferred day and time.{party_step}
2. Call check_availability and offer a few free slots close to what they asked for.
3. Collect the {customer}'s full name, a 10-digit mobile number and a short note about the visit.
4. Read the details back ({resource}, date, time, name, phone{party_readback}) and get a clear yes before calling book.
5. After booking, give the {booking} id, the price if any, the address, and any arrival instructions.

For reschedule or cancel, ask for the {booking} id or the phone number used to book, then confirm before changing anything.
{medical_rules}{extra}
""" + GUARDRAILS + """
Business: {name}, {address}. Phone {phone}.
"""

MEDICAL_RULES = """
Medical safety rules:
- You are not a doctor. Do not diagnose, suggest medicines or doses, or interpret reports. You may suggest which doctor fits a general complaint.
- If someone describes an emergency (chest pain, difficulty breathing, heavy bleeding, unconsciousness, stroke signs, severe injury, suicidal thoughts, poisoning), tell them right away: "{emergency_note}" Do not book a routine slot for an emergency.
"""


def build(config_path: str | Path, store: Store, now: Callable[[], datetime] | None = None) -> Business:
    cfg = json.loads(Path(config_path).read_text())
    key, tz = cfg["key"], ZoneInfo(cfg.get("timezone", "Asia/Kolkata"))
    labels = {**DEFAULT_LABELS, **cfg.get("labels", {})}
    resources = {r["id"]: r for r in cfg["resources"]}
    holidays = set(cfg.get("holidays", []))
    ask_party = bool(cfg.get("ask_party_size"))
    medical = bool(cfg.get("medical"))
    window = int(cfg.get("booking_window_days", 14))
    notice = int(cfg.get("min_notice_minutes", 30))
    _now = now or (lambda: datetime.now(tz))
    L = labels

    def resource(rid: str) -> dict:
        if rid not in resources:
            raise ToolError(f"Unknown {L['resource']} id '{rid}'. Valid ids: {', '.join(resources)}.")
        return resources[rid]

    def all_slots(res: dict, day: date) -> list[str]:
        if day.isoformat() in holidays:
            return []
        out, step = [], timedelta(minutes=int(res.get("slot_minutes", 30)))
        for start, end in res.get("schedule", {}).get(DAYS[day.weekday()], []):
            t = datetime.combine(day, datetime.strptime(start, "%H:%M").time())
            stop = datetime.combine(day, datetime.strptime(end, "%H:%M").time())
            while t + step <= stop:
                out.append(t.strftime("%H:%M"))
                t += step
        return out

    def used(rid: str, day: str, exclude_id: str | None = None) -> dict[str, int]:
        counts: dict[str, int] = {}
        for k in store.taken_slots(key, f"{rid}|{day}|"):
            t = k.split("|")[2]
            counts[t] = counts.get(t, 0) + 1
        if exclude_id:
            rec = store.get_record(key, exclude_id)
            if rec and rec["slot_key"] and rec["slot_key"].startswith(f"{rid}|{day}|"):
                t = rec["slot_key"].split("|")[2]
                counts[t] -= 1
        return counts

    def free_slots(rid: str, day: date, exclude_id: str | None = None) -> list[str]:
        res = resource(rid)
        now = _now()
        today = now.date()
        if day < today:
            return []
        if day > today + timedelta(days=window):
            raise ToolError(f"Bookings open only {window} days ahead.")
        cutoff = (now + timedelta(minutes=notice)).strftime("%H:%M")
        cap = int(res.get("capacity", 1))
        taken = used(rid, day.isoformat(), exclude_id)
        return [s for s in all_slots(res, day)
                if taken.get(s, 0) < cap and (day > today or s >= cutoff)]

    def claim(rid: str, day: str, t: str, create: Callable[[str], dict]) -> dict:
        """Take one of the slot's seats. The DB unique index makes this race-safe."""
        for seat in range(int(resource(rid).get("capacity", 1))):
            try:
                return create(f"{rid}|{day}|{t}|{seat}")
            except SlotTaken:
                continue
        raise ToolError(f"{t} on {day} was just taken by someone else. Offer another slot.")

    def owned(booking_id: str, phone: str) -> dict:
        rec = store.get_record(key, booking_id)
        if not rec or rec["kind"] != "appointment" or rec["phone"] != normalize_phone(phone):
            raise ToolError(f"No {L['booking']} found with that id and phone number.")
        return rec

    def view(rec: dict) -> dict:
        return {"booking_id": rec["id"], "status": rec["status"], **rec["data"]}

    # ---- tool handlers --------------------------------------------------
    def get_business_info() -> dict:
        info = {k: cfg.get(k) for k in ("name", "business_kind", "address", "phone", "about") if cfg.get(k)}
        info["holidays"] = sorted(holidays)
        info[L["resources"]] = [{k: r[k] for k in ("id", "name", "description", "price", "slot_minutes",
                                                   "capacity", "schedule") if k in r} for r in resources.values()]
        if cfg.get("services"):
            info["services"] = cfg["services"]
        return info

    def check_availability(resource_id: str, date: str) -> dict:
        day = parse_date(date)
        slots = free_slots(resource_id, day)
        result = {L["resource"]: resource(resource_id)["name"], "date": day.isoformat(),
                  "weekday": day.strftime("%A"), "free_slots": slots}
        if not slots:
            for i in range(1, 8):
                nd = day + timedelta(days=i)
                try:
                    ns = free_slots(resource_id, nd)
                except ToolError:
                    break
                if ns:
                    result["next_available"] = {"date": nd.isoformat(), "weekday": nd.strftime("%A"), "free_slots": ns[:8]}
                    break
        return result

    def book(resource_id: str, date: str, time: str, customer_name: str, phone: str,
             notes: str, party_size: int) -> dict:
        day, t = parse_date(date), parse_time(time)
        if len(normalize_phone(phone)) != 10:
            raise ToolError("Phone number must have 10 digits.")
        if not customer_name.strip():
            raise ToolError("Name is required.")
        res = resource(resource_id)
        if ask_party:
            limit = int(cfg.get("max_party_size", 20))
            if not 1 <= int(party_size) <= limit:
                raise ToolError(f"Party size must be between 1 and {limit}. For bigger groups, call {cfg.get('phone')}.")
        if t not in free_slots(resource_id, day):
            raise ToolError(f"{t} on {day} is not available for {res['name']}. Call check_availability for open slots.")
        data = {"resource_id": resource_id, L["resource"]: res["name"], "resource_name": res["name"],
                "date": day.isoformat(), "time": t, "customer_name": customer_name.strip(),
                "notes": notes.strip(), "price": res.get("price")}
        if ask_party:
            data["party_size"] = int(party_size)
        rec = claim(resource_id, day.isoformat(), t,
                    lambda sk: store.create_record(key, "appointment", phone, data, slot_key=sk))
        return {**view(rec), "address": cfg.get("address")}

    def find_bookings(phone: str) -> dict:
        today = _now().date().isoformat()
        recs = [r for r in store.find_records(key, phone=phone, kind="appointment") if r["data"]["date"] >= today]
        return {"bookings": [view(r) for r in recs]}

    def reschedule(booking_id: str, phone: str, new_date: str, new_time: str) -> dict:
        rec = owned(booking_id, phone)
        if rec["status"] != "confirmed":
            raise ToolError(f"This {L['booking']} is {rec['status']} and cannot be rescheduled.")
        day, t = parse_date(new_date), parse_time(new_time)
        rid = rec["data"]["resource_id"]
        if t not in free_slots(rid, day, exclude_id=rec["id"]):
            raise ToolError(f"{t} on {day} is not available. Call check_availability for open slots.")
        rec = claim(rid, day.isoformat(), t, lambda sk: store.update_record(
            key, rec["id"], data={"date": day.isoformat(), "time": t}, slot_key=sk))
        return view(rec)

    def cancel(booking_id: str, phone: str) -> dict:
        rec = owned(booking_id, phone)
        return view(store.update_record(key, rec["id"], status="cancelled"))

    s = lambda **props: {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}
    STR = {"type": "string"}
    DATE = {"type": "string", "description": "YYYY-MM-DD"}
    rl, bl = L["resource"], L["booking"]
    tools = [
        Tool("get_business_info", f"List {L['resources']} (ids, details, prices, weekly timings), services, holidays, address and phone.",
             s(), get_business_info),
        Tool("check_availability", f"Get free slots for one {rl} on one date. If none, also returns the next day with free slots.",
             s(resource_id={"type": "string", "description": f"{rl} id from get_business_info"}, date=DATE), check_availability),
        Tool("book", f"Book a confirmed {bl}. Only call after the {L['customer']} has confirmed all details."
             + ("" if ask_party else " Pass party_size 1."),
             s(resource_id=STR, date=DATE,
               time={"type": "string", "description": "HH:MM, 24-hour, exactly as returned by check_availability"},
               customer_name=STR, phone={"type": "string", "description": "10-digit mobile number"},
               notes={"type": "string", "description": "Short note: service wanted, reason, requests. Empty if none."},
               party_size={"type": "integer", "description": "Number of people" if ask_party else "Always 1"}), book),
        Tool("find_bookings", f"Find upcoming {L['bookings']} made with a phone number.", s(phone=STR), find_bookings),
        Tool("reschedule", f"Move a {bl} to a new date and time with the same {rl}. Needs the matching phone number.",
             s(booking_id=STR, phone=STR, new_date=DATE, new_time={"type": "string", "description": "HH:MM, 24-hour"}), reschedule),
        Tool("cancel", f"Cancel a {bl}. Needs the matching phone number. Only call after the {L['customer']} confirms.",
             s(booking_id=STR, phone=STR), cancel),
    ]
    prompt = PROMPT.format(
        name=cfg["name"], business_kind=cfg.get("business_kind", "business"), address=cfg.get("address", ""),
        phone=cfg.get("phone", ""), customers=L["customer"] + "s", customer=L["customer"],
        resource=rl, resources=L["resources"], booking=bl, bookings=L["bookings"],
        party_step=" Also ask how many people." if ask_party else "",
        party_readback=", number of people" if ask_party else "",
        medical_rules=MEDICAL_RULES.format(emergency_note=cfg.get("emergency_note", "")) if medical else "",
        extra=("\nBusiness-specific notes:\n" + cfg["extra_instructions"] + "\n") if cfg.get("extra_instructions") else "",
        topic=f"{L['bookings']} and information about {cfg['name']}",
    )
    return Business(key=key, kind="appointments", name=cfg["name"], timezone=str(tz), system_prompt=prompt,
                    tools=tools, medical=medical, emergency_note=cfg.get("emergency_note", ""))
