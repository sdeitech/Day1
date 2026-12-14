"""The LangGraph conversational agent.

Graph shape::

    START -> understand -> (router) -> one of
        flower_flow | doctor_flow | track_flow | cancel_flow
        address_flow | reschedule_flow | confirm_guard | smalltalk
      -> END

The agent can build a *draft* booking and show a confirmation card. It can
NEVER confirm one: approval happens only through POST /api/bookings/{id}/confirm,
which the Confirm button calls with the card's hash and an Idempotency-Key.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Optional

from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session

from app.agent import llm
from app.agent.offline_parser import ParseResult, extract_slots
from app.agent.offline_parser import parse as offline_parse
from app.agent.state import AgentState
from app.models import Booking, BookingStatus, User
from app.providers.faults import FaultPlan
from app.providers.mock_provider import MockProviderGateway
from app.services import booking_service
from app.services.errors import BookingError

logger = logging.getLogger(__name__)

FLOWER_SLOT_ORDER = ["flower_type", "quantity", "recipient_name", "delivery_date", "delivery_address"]
DOCTOR_SLOT_ORDER = ["specialization", "city", "appointment_date"]

SLOT_QUESTIONS = {
    "flower_type": "Which flowers would you like? For example roses, tulips, lilies, orchids, sunflowers, carnations or gerberas.",
    "quantity": "How many stems should I arrange?",
    "recipient_name": "Who is the delivery for? Please give me the recipient's name.",
    "delivery_date": "Which date should it be delivered on? You can say 'tomorrow' or a date like 2027-01-05.",
    "delivery_address": "What is the full delivery address, including the city and PIN code?",
    "specialization": "Which kind of specialist do you need? For example cardiologist, dermatologist, dentist, orthopedic, pediatrician, ENT or general physician.",
    "city": "Which city should I look in?",
    "appointment_date": "Which date suits you? You can say 'next Monday' or a date like 2027-01-05.",
}

MEDICAL_DISCLAIMER = (
    "I only handle appointment scheduling - I can't give medical advice. "
    "A clinician will take care of that at the visit."
)


@dataclass
class AgentContext:
    """Everything a node needs that is not part of the serialisable state."""

    db: Session
    user: User
    conversation_id: int
    fault: FaultPlan


# --------------------------------------------------------------------- helpers
def _today() -> date:
    return datetime.now(timezone.utc).date()


def _money(amount: Decimal, currency: str = "INR") -> str:
    return f"{currency} {Decimal(amount):.2f}"


def _parse_pick(message: str) -> dict[str, Any]:
    """Decode a '/pick key=value' message produced by an option chip."""
    body = message[len("/pick "):].strip()
    out: dict[str, Any] = {}
    for part in body.split():
        if "=" in part:
            key, _, value = part.partition("=")
            out[key.strip()] = value.strip()
    return out


def _merge_slots(state: dict[str, Any], new: dict[str, Any]) -> None:
    slots = dict(state.get("slots") or {})
    slots.update({k: v for k, v in new.items() if v not in (None, "", [])})
    state["slots"] = slots


def _reset_flow(state: dict[str, Any]) -> None:
    state["slots"] = {}
    state["pending_slot"] = None
    state["stage"] = "idle"
    state["draft_booking_id"] = None
    state["domain"] = None


def _ask(state: dict[str, Any], slot: str, prefix: str = "") -> dict[str, Any]:
    state["pending_slot"] = slot
    state["stage"] = "collecting"
    state["reply"] = (prefix + " " if prefix else "") + SLOT_QUESTIONS[slot]
    return state


def _booking_summary(b: Booking) -> str:
    d = b.details or {}
    if b.domain == "flower":
        what = f"{d.get('quantity')} x {d.get('product_name')} for {d.get('recipient_name')} on {d.get('delivery_date')}"
    else:
        what = (f"{d.get('specialization')} appointment with {d.get('doctor_name')} "
                f"on {d.get('appointment_date')} at {d.get('slot_time')}")
    status = b.status.replace("_", " ")
    line = f"{b.reference} - {what} - {_money(b.total_amount, b.currency)} - {status}"
    if b.needs_attention_reason:
        line += f" ({b.needs_attention_reason})"
    return line


# ----------------------------------------------------------------------- nodes
def make_understand(ctx: AgentContext):
    def understand(state: AgentState) -> dict[str, Any]:
        message = state.get("message", "")
        patch: dict[str, Any] = {"fallback_notice": None}

        # Structured option clicks bypass NLU entirely.
        if message.startswith("/pick "):
            picked = _parse_pick(message)
            merged = dict(state.get("slots") or {})
            if "sku" in picked:
                merged["sku"] = picked["sku"]
            if "doctor" in picked:
                merged["doctor_code"] = picked["doctor"]
            if "slot" in picked:
                merged["slot_time"] = picked["slot"]
            for key in ("flower_type", "specialization", "city"):
                if key in picked:
                    merged[key] = picked[key].replace("_", " ")
            patch["slots"] = merged
            patch["intent"] = f"book_{state.get('domain') or 'flower'}"
            patch["mode"] = state.get("mode", "offline")
            return patch

        pending = state.get("pending_slot")
        domain = state.get("domain")
        result: ParseResult
        mode = "offline"
        provider = llm.active_provider()

        if provider:
            try:
                result = llm.parse_with_llm(
                    message,
                    today_iso=state.get("today", _today().isoformat()),
                    history=state.get("history") or [],
                    pending_slot=pending,
                    active_domain=domain,
                )
                mode = provider
            except llm.LLMUnavailable as exc:
                logger.warning("%s unavailable, falling back to offline parser: %s", provider, exc)
                result = offline_parse(message, pending_slot=pending, active_domain=domain)
                label = "Claude" if provider == "claude" else "The AI model"
                patch["fallback_notice"] = (
                    f"{label} could not be reached, so I switched to offline mode for this message."
                )
        else:
            result = offline_parse(message, pending_slot=pending, active_domain=domain)

        patch["mode"] = mode
        patch["intent"] = result.intent
        if result.target_reference:
            patch["target_reference"] = result.target_reference

        new_domain = result.domain or domain
        # A fresh booking request in the other domain restarts slot collection.
        if result.intent in ("book_flower", "book_doctor"):
            wanted = "flower" if result.intent == "book_flower" else "doctor"
            if domain and wanted != domain:
                patch["slots"] = {}
                patch["draft_booking_id"] = None
                patch["pending_slot"] = None
            new_domain = wanted
        patch["domain"] = new_domain

        slots = dict(state.get("slots") or {}) if "slots" not in patch else dict(patch["slots"])
        extra = dict(result.slots)
        if mode != "offline" and pending and pending not in extra:
            extra.update(extract_slots(message, new_domain, pending))
        slots.update({k: v for k, v in extra.items() if v not in (None, "", [])})
        patch["slots"] = slots
        return patch

    return understand


def route(state: AgentState) -> str:
    intent = state.get("intent") or "unknown"
    stage = state.get("stage") or "idle"
    if intent == "confirm_attempt":
        return "confirm_guard"
    if intent == "track":
        return "track_flow"
    if intent == "cancel":
        return "cancel_flow"
    if intent == "change_address" or stage == "changing_address":
        return "address_flow"
    if intent == "reschedule" or stage == "rescheduling":
        return "reschedule_flow"
    if intent == "book_flower":
        return "flower_flow"
    if intent == "book_doctor":
        return "doctor_flow"
    if intent in ("greeting", "help", "unknown"):
        if state.get("domain") and state.get("pending_slot"):
            return "flower_flow" if state["domain"] == "flower" else "doctor_flow"
        return "smalltalk"
    return "smalltalk"


def make_flower_flow(ctx: AgentContext):
    def flower_flow(state: AgentState) -> dict[str, Any]:
        patch: dict[str, Any] = dict(state)
        patch["domain"] = "flower"
        slots = dict(state.get("slots") or {})
        gateway = MockProviderGateway(ctx.db, ctx.fault)

        for slot in FLOWER_SLOT_ORDER:
            if not slots.get(slot):
                if slot == "flower_type":
                    products = gateway.list_flower_products(limit=50)
                    patch["options"] = [
                        {"label": p.flower_type.title(), "value": f"/pick flower_type={p.flower_type}",
                         "kind": "slot"}
                        for p in {p.flower_type: p for p in products}.values()
                    ]
                return _ask(patch, slot)

        if not slots.get("sku"):
            products = gateway.list_flower_products(slots["flower_type"], limit=6)
            if not products:
                slots.pop("flower_type", None)
                patch["slots"] = slots
                return _ask(patch, "flower_type", "TEST PROVIDER has nothing in that category.")
            qty = int(slots["quantity"])
            lines = [
                f"- {p.display_name} - {_money(Decimal(p.unit_price), p.currency)} per stem "
                f"- {_money(Decimal(p.unit_price) * qty, p.currency)} for {qty}"
                for p in products
            ]
            patch["options"] = [
                {"label": f"{p.display_name} ({_money(Decimal(p.unit_price) * qty, p.currency)})",
                 "value": f"/pick sku={p.sku}", "kind": "slot"}
                for p in products
            ]
            patch["stage"] = "choosing_product"
            patch["pending_slot"] = "sku"
            patch["reply"] = (
                f"Here is what TEST PROVIDER has for {qty} {slots['flower_type']} stems to "
                f"{slots['recipient_name']} on {slots['delivery_date']}:\n" + "\n".join(lines) +
                "\n\nWhich one should I put on the confirmation card?"
            )
            return patch

        try:
            booking = booking_service.create_flower_draft(
                ctx.db, ctx.user,
                sku=slots["sku"],
                quantity=int(slots["quantity"]),
                recipient_name=str(slots["recipient_name"]),
                delivery_address=str(slots["delivery_address"]),
                delivery_date=date.fromisoformat(str(slots["delivery_date"])),
                city=str(slots.get("city") or "Bengaluru"),
                note=slots.get("note"),
                conversation_id=ctx.conversation_id,
                fault=ctx.fault,
            )
        except BookingError as exc:
            patch["reply"] = f"I couldn't prepare that order: {exc.message}"
            if exc.code in ("invalid_delivery_date",):
                slots.pop("delivery_date", None)
                patch["slots"] = slots
                return _ask(patch, "delivery_date", patch["reply"])
            if exc.code in ("unknown_product", "insufficient_stock"):
                slots.pop("sku", None)
                patch["slots"] = slots
            patch["options"] = []
            return patch

        patch["draft_booking_id"] = booking.id
        patch["card_booking_id"] = booking.id
        patch["stage"] = "awaiting_confirmation"
        patch["pending_slot"] = None
        patch["options"] = []
        patch["reply"] = (
            f"Here is your confirmation card for {booking.reference}. "
            f"Nothing is booked yet - press Confirm on the card to place it with TEST PROVIDER."
        )
        return patch

    return flower_flow


def make_doctor_flow(ctx: AgentContext):
    def doctor_flow(state: AgentState) -> dict[str, Any]:
        patch: dict[str, Any] = dict(state)
        patch["domain"] = "doctor"
        slots = dict(state.get("slots") or {})
        gateway = MockProviderGateway(ctx.db, ctx.fault)

        for slot in DOCTOR_SLOT_ORDER:
            if not slots.get(slot):
                if slot == "specialization":
                    patch["options"] = [
                        {"label": s.title(), "value": f"/pick specialization={s.replace(' ', '_')}",
                         "kind": "slot"}
                        for s in ["cardiologist", "dermatologist", "general physician",
                                  "dentist", "orthopedic", "pediatrician", "ent"]
                    ]
                return _ask(patch, slot)

        if not slots.get("doctor_code"):
            doctors = gateway.list_doctors(slots["specialization"], slots["city"], limit=6)
            if not doctors:
                any_city = gateway.list_doctors(slots["specialization"], None, limit=6)
                if not any_city:
                    slots.pop("specialization", None)
                    patch["slots"] = slots
                    return _ask(patch, "specialization",
                                "TEST PROVIDER has no one in that speciality.")
                cities = sorted({d.city for d in any_city})
                slots.pop("city", None)
                patch["slots"] = slots
                patch["options"] = [
                    {"label": c, "value": f"/pick city={c}", "kind": "slot"} for c in cities
                ]
                return _ask(patch, "city",
                            f"No {slots.get('specialization', 'specialist')} in that city. "
                            f"TEST PROVIDER covers: {', '.join(cities)}.")
            lines = [
                f"- {d.full_name}, {d.specialization} at {d.clinic}, {d.city} "
                f"- {_money(Decimal(d.consultation_fee), d.currency)}"
                for d in doctors
            ]
            patch["options"] = [
                {"label": f"{d.full_name} ({_money(Decimal(d.consultation_fee), d.currency)})",
                 "value": f"/pick doctor={d.code}", "kind": "slot"}
                for d in doctors
            ]
            patch["stage"] = "choosing_doctor"
            patch["pending_slot"] = "doctor_code"
            patch["reply"] = (
                f"TEST PROVIDER has these {slots['specialization']}s in {slots['city']} "
                f"for {slots['appointment_date']}:\n" + "\n".join(lines) +
                "\n\nWhich doctor should I hold a slot with?"
            )
            return patch

        doctors = [d for d in gateway.list_doctors(limit=200) if d.code == slots["doctor_code"]]
        doctor = doctors[0] if doctors else None
        if doctor is None:
            slots.pop("doctor_code", None)
            patch["slots"] = slots
            patch["reply"] = "That doctor is not in the TEST PROVIDER directory any more."
            return patch

        if not slots.get("slot_time"):
            patch["options"] = [
                {"label": t, "value": f"/pick slot={t}", "kind": "slot"} for t in doctor.slot_times
            ]
            patch["stage"] = "choosing_slot"
            patch["pending_slot"] = "slot_time"
            patch["reply"] = (
                f"{doctor.full_name} has these slots on {slots['appointment_date']}: "
                f"{', '.join(doctor.slot_times)}. Which one works for you?"
            )
            return patch

        patient = slots.get("patient_name") or state.get("user_display_name") or "Guest"
        try:
            booking = booking_service.create_doctor_draft(
                ctx.db, ctx.user,
                doctor_code=str(slots["doctor_code"]),
                appointment_date=date.fromisoformat(str(slots["appointment_date"])),
                slot_time=str(slots["slot_time"]),
                patient_name=str(patient),
                reason=slots.get("reason"),
                conversation_id=ctx.conversation_id,
                fault=ctx.fault,
            )
        except BookingError as exc:
            patch["reply"] = f"I couldn't prepare that appointment: {exc.message}"
            if exc.code == "slot_unavailable":
                slots.pop("slot_time", None)
                patch["slots"] = slots
                patch["options"] = [
                    {"label": t, "value": f"/pick slot={t}", "kind": "slot"} for t in doctor.slot_times
                ]
                patch["pending_slot"] = "slot_time"
                patch["stage"] = "choosing_slot"
            elif exc.code == "invalid_appointment_date":
                slots.pop("appointment_date", None)
                patch["slots"] = slots
                return _ask(patch, "appointment_date", patch["reply"])
            return patch

        patch["draft_booking_id"] = booking.id
        patch["card_booking_id"] = booking.id
        patch["stage"] = "awaiting_confirmation"
        patch["pending_slot"] = None
        patch["options"] = []
        patch["reply"] = (
            f"Here is your appointment confirmation card for {booking.reference}. "
            f"Nothing is booked yet - press Confirm on the card to place it with TEST PROVIDER. "
            + MEDICAL_DISCLAIMER
        )
        return patch

    return doctor_flow


def make_confirm_guard(ctx: AgentContext):
    def confirm_guard(state: AgentState) -> dict[str, Any]:
        patch: dict[str, Any] = dict(state)
        patch["options"] = []
        draft_id = state.get("draft_booking_id")
        if draft_id:
            booking = ctx.db.get(Booking, draft_id)
            if booking and booking.user_id == ctx.user.id:
                if booking.status == BookingStatus.PENDING_CONFIRMATION.value:
                    patch["card_booking_id"] = booking.id
                    patch["reply"] = (
                        "For your safety I never book from a chat message. Please press the "
                        f"Confirm button on the card for {booking.reference} - that is the only "
                        "action that places the booking."
                    )
                    return patch
                if booking.status == BookingStatus.CONFIRMED.value:
                    patch["reply"] = (
                        f"{booking.reference} is already confirmed with TEST PROVIDER "
                        f"(provider reference {booking.provider_ref})."
                    )
                    return patch
        patch["reply"] = (
            "I never treat a typed 'yes' as an approval. When a confirmation card is on screen, "
            "press its Confirm button and I will place the booking."
        )
        return patch

    return confirm_guard


def make_track_flow(ctx: AgentContext):
    def track_flow(state: AgentState) -> dict[str, Any]:
        patch: dict[str, Any] = dict(state)
        patch["options"] = []
        ref = state.get("target_reference")
        bookings = booking_service.list_user_bookings(ctx.db, ctx.user)
        if ref:
            bookings = [b for b in bookings if b.reference == ref]
            if not bookings:
                patch["reply"] = f"I can't find a booking with reference {ref} on your account."
                return patch
        if not bookings:
            patch["reply"] = ("You have no bookings yet. Try 'Send 12 red roses to Priya tomorrow' "
                              "or 'Book a cardiologist next Monday in Bengaluru'.")
            return patch
        patch["booking_ids"] = [b.id for b in bookings]
        patch["reply"] = "Here is where your bookings stand:\n" + "\n".join(
            _booking_summary(b) for b in bookings[:10]
        )
        return patch

    return track_flow


def _resolve_reference(ctx: AgentContext, ref: Optional[str], domain: Optional[str] = None) -> Optional[Booking]:
    bookings = booking_service.list_user_bookings(ctx.db, ctx.user)
    if ref:
        return next((b for b in bookings if b.reference == ref), None)
    active = [
        b for b in bookings
        if b.status in (BookingStatus.CONFIRMED.value, BookingStatus.PENDING_CONFIRMATION.value)
        and (domain is None or b.domain == domain)
    ]
    return active[0] if len(active) == 1 else None


def make_cancel_flow(ctx: AgentContext):
    def cancel_flow(state: AgentState) -> dict[str, Any]:
        patch: dict[str, Any] = dict(state)
        patch["options"] = []
        booking = _resolve_reference(ctx, state.get("target_reference"))
        if booking is None:
            candidates = [
                b for b in booking_service.list_user_bookings(ctx.db, ctx.user)
                if b.status in (BookingStatus.CONFIRMED.value, BookingStatus.PENDING_CONFIRMATION.value)
            ]
            if not candidates:
                patch["reply"] = "You have no active bookings to cancel."
                return patch
            patch["booking_ids"] = [b.id for b in candidates]
            patch["reply"] = ("Which booking should I cancel? Tell me the reference, or use the "
                              "Cancel button in My Bookings:\n" +
                              "\n".join(_booking_summary(b) for b in candidates[:10]))
            return patch
        try:
            booking = booking_service.cancel_booking(
                ctx.db, ctx.user, booking.id, reason="cancelled from chat", fault=ctx.fault
            )
        except BookingError as exc:
            patch["reply"] = (f"TEST PROVIDER refused to cancel {booking.reference}: {exc.message} "
                              "The booking is unchanged - please try again shortly.")
            patch["booking_ids"] = [booking.id]
            return patch
        patch["booking_ids"] = [booking.id]
        patch["target_reference"] = None
        patch["reply"] = (f"{booking.reference} is cancelled. Nothing was charged - this is a "
                          "TEST PROVIDER simulation.")
        return patch

    return cancel_flow


def make_address_flow(ctx: AgentContext):
    def address_flow(state: AgentState) -> dict[str, Any]:
        patch: dict[str, Any] = dict(state)
        patch["options"] = []
        slots = dict(state.get("slots") or {})
        booking = _resolve_reference(ctx, state.get("target_reference"), domain="flower")
        if booking is None:
            flowers = [b for b in booking_service.list_user_bookings(ctx.db, ctx.user)
                       if b.domain == "flower" and b.status not in
                       (BookingStatus.CANCELLED.value, BookingStatus.FAILED.value)]
            if not flowers:
                patch["reply"] = "You have no flower orders with a delivery address to change."
                return patch
            patch["booking_ids"] = [b.id for b in flowers]
            patch["reply"] = ("Which order's address should I change? Give me the reference:\n" +
                              "\n".join(_booking_summary(b) for b in flowers[:10]))
            return patch

        address = slots.get("delivery_address")
        if not address or len(str(address).strip()) < 5:
            address = None
        if not address:
            patch["target_reference"] = booking.reference
            patch["stage"] = "changing_address"
            patch["pending_slot"] = "delivery_address"
            patch["reply"] = (f"What is the new delivery address for {booking.reference}? "
                              f"The current one is: {booking.details.get('delivery_address')}")
            return patch

        try:
            booking = booking_service.change_delivery_address(
                ctx.db, ctx.user, booking.id, str(address), fault=ctx.fault
            )
        except BookingError as exc:
            patch["reply"] = (f"TEST PROVIDER refused the address change for {booking.reference}: "
                              f"{exc.message} The original address is unchanged.")
            patch["stage"] = "idle"
            patch["pending_slot"] = None
            return patch

        patch["booking_ids"] = [booking.id]
        patch["stage"] = "idle"
        patch["pending_slot"] = None
        patch["target_reference"] = None
        slots.pop("delivery_address", None)
        patch["slots"] = slots
        patch["reply"] = f"Updated. {booking.reference} will now be delivered to: {address}"
        return patch

    return address_flow


def make_reschedule_flow(ctx: AgentContext):
    def reschedule_flow(state: AgentState) -> dict[str, Any]:
        patch: dict[str, Any] = dict(state)
        patch["options"] = []
        slots = dict(state.get("slots") or {})
        booking = _resolve_reference(ctx, state.get("target_reference"), domain="doctor")
        if booking is None:
            appts = [b for b in booking_service.list_user_bookings(ctx.db, ctx.user)
                     if b.domain == "doctor" and b.status not in
                     (BookingStatus.CANCELLED.value, BookingStatus.FAILED.value)]
            if not appts:
                patch["reply"] = "You have no appointments to reschedule."
                return patch
            patch["booking_ids"] = [b.id for b in appts]
            patch["reply"] = ("Which appointment should I move? Give me the reference:\n" +
                              "\n".join(_booking_summary(b) for b in appts[:10]))
            return patch

        gateway = MockProviderGateway(ctx.db, ctx.fault)
        doctors = [d for d in gateway.list_doctors(limit=200)
                   if d.code == booking.details.get("doctor_code")]
        doctor = doctors[0] if doctors else None

        new_date = slots.get("appointment_date")
        new_slot = slots.get("slot_time")
        if not new_date:
            patch["target_reference"] = booking.reference
            patch["stage"] = "rescheduling"
            patch["pending_slot"] = "appointment_date"
            patch["reply"] = (f"Which date should I move {booking.reference} to? "
                              f"It is currently {booking.details.get('appointment_date')} "
                              f"at {booking.details.get('slot_time')}.")
            return patch
        if not new_slot:
            patch["target_reference"] = booking.reference
            patch["stage"] = "rescheduling"
            patch["pending_slot"] = "slot_time"
            patch["options"] = [
                {"label": t, "value": f"/pick slot={t}", "kind": "slot"}
                for t in (doctor.slot_times if doctor else [])
            ]
            patch["reply"] = (f"Which time on {new_date}? "
                              f"{doctor.full_name if doctor else 'The doctor'} has: "
                              f"{', '.join(doctor.slot_times) if doctor else 'no published slots'}.")
            return patch

        try:
            booking = booking_service.reschedule_appointment(
                ctx.db, ctx.user, booking.id,
                date.fromisoformat(str(new_date)), str(new_slot), fault=ctx.fault,
            )
        except BookingError as exc:
            patch["reply"] = (f"TEST PROVIDER refused the reschedule for {booking.reference}: "
                              f"{exc.message} The original appointment still stands.")
            if exc.code == "slot_unavailable":
                slots.pop("slot_time", None)
                patch["slots"] = slots
                patch["pending_slot"] = "slot_time"
                patch["stage"] = "rescheduling"
                patch["target_reference"] = booking.reference
            else:
                patch["stage"] = "idle"
                patch["pending_slot"] = None
            return patch

        patch["booking_ids"] = [booking.id]
        patch["stage"] = "idle"
        patch["pending_slot"] = None
        patch["target_reference"] = None
        slots.pop("appointment_date", None)
        slots.pop("slot_time", None)
        patch["slots"] = slots
        patch["reply"] = (f"{booking.reference} is moved to {new_date} at {new_slot}. "
                          + MEDICAL_DISCLAIMER)
        return patch

    return reschedule_flow


def make_smalltalk(ctx: AgentContext):
    def smalltalk(state: AgentState) -> dict[str, Any]:
        patch: dict[str, Any] = dict(state)
        name = state.get("user_display_name") or "there"
        patch["options"] = [
            {"label": "Send flowers", "value": "I want to send flowers", "kind": "command"},
            {"label": "Book a doctor", "value": "I want to book a doctor appointment", "kind": "command"},
            {"label": "My bookings", "value": "track my bookings", "kind": "command"},
        ]
        patch["reply"] = (
            f"Hi {name}! I'm a TEST SYSTEM booking assistant - every provider, price and payment "
            "here is simulated. I can do two things:\n"
            "1. Flower delivery - for example \"Send 12 red roses to Priya tomorrow\".\n"
            "2. Doctor appointments - for example \"Book a cardiologist next Monday in Bengaluru\".\n"
            "I can also track, change, reschedule or cancel anything you've booked. "
            "I only ever place a booking when you press Confirm on a card."
        )
        return patch

    return smalltalk


# --------------------------------------------------------------------- builder
def build_graph(ctx: AgentContext):
    """Compile the LangGraph state machine for one request."""
    graph = StateGraph(AgentState)
    graph.add_node("understand", make_understand(ctx))
    graph.add_node("flower_flow", make_flower_flow(ctx))
    graph.add_node("doctor_flow", make_doctor_flow(ctx))
    graph.add_node("track_flow", make_track_flow(ctx))
    graph.add_node("cancel_flow", make_cancel_flow(ctx))
    graph.add_node("address_flow", make_address_flow(ctx))
    graph.add_node("reschedule_flow", make_reschedule_flow(ctx))
    graph.add_node("confirm_guard", make_confirm_guard(ctx))
    graph.add_node("smalltalk", make_smalltalk(ctx))

    graph.add_edge(START, "understand")
    graph.add_conditional_edges(
        "understand",
        route,
        {
            "flower_flow": "flower_flow",
            "doctor_flow": "doctor_flow",
            "track_flow": "track_flow",
            "cancel_flow": "cancel_flow",
            "address_flow": "address_flow",
            "reschedule_flow": "reschedule_flow",
            "confirm_guard": "confirm_guard",
            "smalltalk": "smalltalk",
        },
    )
    for node in ("flower_flow", "doctor_flow", "track_flow", "cancel_flow",
                 "address_flow", "reschedule_flow", "confirm_guard", "smalltalk"):
        graph.add_edge(node, END)
    return graph.compile()
