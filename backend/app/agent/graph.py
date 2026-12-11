"""Appointment booking graph.

triage --(clear?)--> find_doctors -> select_doctors* -> load_slots -> select_slot*
       -> collect_details* -> book -> END
(* = pauses with interrupt() so the UI can show checkboxes / radio buttons / a form)
"""
import re
from datetime import datetime
from typing import Any

from langchain_core.messages import AIMessage, HumanMessage
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.types import interrupt

from .. import repository
from .triage import run_triage

PHONE_RE = re.compile(r"^\+?[0-9][0-9 \-]{8,16}[0-9]$")


class BookingState(MessagesState, total=False):
    symptoms_summary: str
    specialties: list[str]
    doctor_options: list[dict]
    selected_doctor_ids: list[int]
    slot_options: list[dict]
    selected_slot_id: int
    patient: dict
    appointment: dict | None


def fmt_slot(iso: str) -> str:
    return datetime.fromisoformat(iso).strftime("%a %d %b, %I:%M %p")


# ---------------- nodes ----------------

def triage(state: BookingState) -> dict:
    result = run_triage(state["messages"])
    update: dict[str, Any] = {"messages": [AIMessage(result.reply)]}
    if state.get("appointment"):  # a previous booking finished in this chat: start a fresh one
        update.update(appointment=None, selected_doctor_ids=[], slot_options=[])
    if result.ready:
        update.update(specialties=list(result.specialties), symptoms_summary=result.symptoms_summary)
    else:
        update["specialties"] = []
    return update


def after_triage(state: BookingState) -> str:
    return "find_doctors" if state.get("specialties") else END


def find_doctors(state: BookingState) -> dict:
    doctors = repository.find_doctors(state["specialties"]) or repository.find_doctors(["General Physician"])
    return {"doctor_options": doctors}


def select_doctors(state: BookingState) -> dict:
    options = state["doctor_options"]
    valid_ids = {d["id"] for d in options}
    error = None
    while True:
        value = interrupt({
            "type": "select_doctors",
            "prompt": "Select one or more doctors you'd like to see, then press Submit.",
            "options": options,
            "error": error,
        })
        ids = value.get("doctor_ids") if isinstance(value, dict) else None
        if isinstance(ids, list) and ids and all(isinstance(i, int) and i in valid_ids for i in ids):
            break
        error = "Please select at least one doctor from the list."

    names = ", ".join(d["name"] for d in options if d["id"] in ids)
    return {"selected_doctor_ids": ids, "messages": [HumanMessage(f"Selected: {names}")]}


def load_slots(state: BookingState) -> dict:
    groups = repository.open_slots(state["selected_doctor_ids"])
    return {"slot_options": [g for g in groups if g["slots"]]}


def after_load_slots(state: BookingState) -> str:
    return "select_slot" if state["slot_options"] else "no_slots"


def no_slots(state: BookingState) -> dict:
    return {"messages": [AIMessage("Sorry, the selected doctor(s) have no open slots this week. Please choose another doctor.")]}


def select_slot(state: BookingState) -> dict:
    groups = state["slot_options"]
    slot_lookup = {s["id"]: (g, s) for g in groups for s in g["slots"]}
    error = None
    while True:
        value = interrupt({
            "type": "select_slot",
            "prompt": "Pick an appointment slot, then press Submit.",
            "options": groups,
            "error": error,
        })
        slot_id = value.get("slot_id") if isinstance(value, dict) else None
        if isinstance(slot_id, int) and slot_id in slot_lookup:
            break
        error = "Please pick one of the available slots."

    group, slot = slot_lookup[slot_id]
    return {
        "selected_slot_id": slot_id,
        "messages": [HumanMessage(f"Slot: {group['doctor_name']} — {fmt_slot(slot['start'])}")],
    }


def collect_details(state: BookingState) -> dict:
    error = None
    while True:
        value = interrupt({
            "type": "patient_details",
            "prompt": "Almost done! Please enter the patient's name and phone number.",
            "error": error,
        })
        value = value if isinstance(value, dict) else {}
        name = str(value.get("name", "")).strip()
        phone = str(value.get("phone", "")).strip()
        digits = re.sub(r"\D", "", phone)
        if not (2 <= len(name) <= 100):
            error = "Please enter a valid name (2–100 characters)."
        elif not PHONE_RE.match(phone) or not (10 <= len(digits) <= 15):
            error = "Please enter a valid phone number (10–15 digits)."
        else:
            break

    return {
        "patient": {"name": name, "phone": phone},
        "messages": [HumanMessage(f"Name: {name}, Phone: {phone}")],
    }


def book(state: BookingState) -> dict:
    patient = state["patient"]
    try:
        appt = repository.book_slot(
            state["selected_slot_id"], patient["name"], patient["phone"], state.get("symptoms_summary", "")
        )
    except repository.SlotUnavailableError:
        return {
            "appointment": None,
            "messages": [AIMessage("Sorry, that slot was just taken. Please pick another one.")],
        }
    msg = (
        f"✅ Your appointment is booked! {appt['doctor_name']} ({appt['specialty']}) on "
        f"{fmt_slot(appt['start'])}. Booking ID: #{appt['appointment_id']}. "
        "Please arrive 10 minutes early."
    )
    return {"appointment": appt, "messages": [AIMessage(msg)]}


def after_book(state: BookingState) -> str:
    return END if state.get("appointment") else "load_slots"


def build_graph(checkpointer=None):
    g = StateGraph(BookingState)
    g.add_node("triage", triage)
    g.add_node("find_doctors", find_doctors)
    g.add_node("select_doctors", select_doctors)
    g.add_node("load_slots", load_slots)
    g.add_node("no_slots", no_slots)
    g.add_node("select_slot", select_slot)
    g.add_node("collect_details", collect_details)
    g.add_node("book", book)

    g.add_edge(START, "triage")
    g.add_conditional_edges("triage", after_triage, ["find_doctors", END])
    g.add_edge("find_doctors", "select_doctors")
    g.add_edge("select_doctors", "load_slots")
    g.add_conditional_edges("load_slots", after_load_slots, ["select_slot", "no_slots"])
    g.add_edge("no_slots", "select_doctors")
    g.add_edge("select_slot", "collect_details")
    g.add_edge("collect_details", "book")
    g.add_conditional_edges("book", after_book, ["load_slots", END])
    return g.compile(checkpointer=checkpointer)
