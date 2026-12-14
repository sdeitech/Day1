"""Chat orchestration: persistence, LangGraph execution, card rendering."""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agent.graph import AgentContext, build_graph
from app.agent.state import load_checkpoint, save_checkpoint
from app.models import Booking, Conversation, Message, User
from app.providers.faults import FaultPlan, load_fault_plan
from app.schemas import ChatOption, ChatResponse, ConfirmationCard
from app.services import booking_service

logger = logging.getLogger(__name__)

HISTORY_LIMIT = 12


def get_or_create_conversation(db: Session, user: User, conversation_id: Optional[int]) -> Conversation:
    """Return the user's conversation, creating one when none is supplied."""
    if conversation_id is not None:
        convo = db.execute(
            select(Conversation).where(
                Conversation.id == conversation_id, Conversation.user_id == user.id
            )
        ).scalar_one_or_none()
        if convo:
            return convo
    convo = Conversation(user_id=user.id, thread_id=uuid.uuid4().hex, title="Booking chat")
    db.add(convo)
    db.commit()
    db.refresh(convo)
    return convo


def _history(db: Session, conversation: Conversation) -> list[dict[str, str]]:
    rows = db.execute(
        select(Message)
        .where(Message.conversation_id == conversation.id)
        .order_by(Message.id.desc())
        .limit(HISTORY_LIMIT)
    ).scalars().all()
    return [{"role": m.role, "content": m.content} for m in reversed(rows)]


def build_confirmation_card(booking: Booking) -> ConfirmationCard:
    """Render the card the user must explicitly click Confirm on."""
    d = booking.details or {}
    if booking.domain == "flower":
        title = f"Flower delivery for {d.get('recipient_name')}"
        lines = [
            f"Item: {d.get('quantity')} x {d.get('product_name')}",
            f"Recipient: {d.get('recipient_name')}",
            f"Delivery date: {d.get('delivery_date')}",
            f"Delivery address: {d.get('delivery_address')}",
        ]
    else:
        title = f"{str(d.get('specialization', '')).title()} appointment"
        lines = [
            f"Doctor: {d.get('doctor_name')} ({d.get('specialization')})",
            f"Clinic: {d.get('clinic')}, {d.get('city')}",
            f"Date: {d.get('appointment_date')} at {d.get('slot_time')}",
            f"Patient: {d.get('patient_name')}",
        ]
    for item in booking.items:
        lines.append(f"{item.description}: {item.quantity} x {Decimal(item.unit_price):.2f}")
    lines.append("Provider: TEST PROVIDER (simulated - nothing real is booked or charged)")

    expires = booking.confirmation_expires_at or datetime.now(timezone.utc)
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    return ConfirmationCard(
        booking_id=booking.id,
        reference=booking.reference,
        domain=booking.domain,
        title=title,
        lines=lines,
        total_amount=Decimal(booking.total_amount),
        currency=booking.currency,
        confirmation_hash=booking.confirmation_hash or booking_service.current_hash(booking),
        expires_at=expires,
        provider_name=booking.provider_name or "TEST PROVIDER",
    )


def run_turn(
    db: Session,
    user: User,
    conversation: Conversation,
    message: str,
    fault: FaultPlan | None = None,
) -> ChatResponse:
    """Execute one conversational turn and persist everything it produced."""
    fault = fault or load_fault_plan(db, user.id)
    history = _history(db, conversation)

    db.add(Message(conversation_id=conversation.id, role="user", content=message, meta={}))
    db.commit()

    persisted = load_checkpoint(db, conversation.thread_id)
    state: dict[str, Any] = {
        **persisted,
        "message": message,
        "today": datetime.now(timezone.utc).date().isoformat(),
        "user_display_name": user.display_name,
        "history": history,
        "reply": "",
        "options": [],
        "card_booking_id": None,
        "booking_ids": [],
        "mode": "offline",
        "fallback_notice": None,
        "intent": None,
    }

    ctx = AgentContext(db=db, user=user, conversation_id=conversation.id, fault=fault)
    graph = build_graph(ctx)
    try:
        result: dict[str, Any] = graph.invoke(state)
    except Exception:  # noqa: BLE001 - a broken turn must not break the session
        logger.exception("Agent turn failed for conversation=%s", conversation.id)
        result = {
            **state,
            "reply": ("Something went wrong while I was working on that. Nothing was booked. "
                      "Could you try again?"),
            "mode": state["mode"],
        }

    card: Optional[ConfirmationCard] = None
    card_id = result.get("card_booking_id")
    if card_id:
        booking = db.get(Booking, int(card_id))
        if booking and booking.user_id == user.id:
            card = build_confirmation_card(booking)

    bookings = []
    if result.get("booking_ids"):
        rows = [db.get(Booking, int(bid)) for bid in result["booking_ids"]]
        bookings = [b for b in rows if b is not None and b.user_id == user.id]

    reply = result.get("reply") or "Sorry, I did not understand that."
    notice = result.get("fallback_notice")
    meta = {
        "intent": result.get("intent"),
        "domain": result.get("domain"),
        "mode": result.get("mode", "offline"),
        "card_booking_id": card_id,
        "options": result.get("options") or [],
    }
    db.add(Message(conversation_id=conversation.id, role="assistant", content=reply, meta=meta))
    save_checkpoint(db, conversation.thread_id, result, {"intent": result.get("intent")})
    db.commit()

    missing = [result["pending_slot"]] if result.get("pending_slot") else []
    return ChatResponse(
        conversation_id=conversation.id,
        reply=reply,
        ai_mode=result.get("mode", "offline"),
        fallback_notice=notice,
        intent=result.get("intent"),
        domain=result.get("domain"),
        missing_slots=missing,
        options=[ChatOption(**o) for o in (result.get("options") or [])],
        confirmation_card=card,
        bookings=[b for b in bookings],  # serialised by the response model
    )
