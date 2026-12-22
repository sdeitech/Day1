"""Florist product order and workshop class tools."""
from __future__ import annotations

from backend.bookings.services import florist_service
from guardrails.tool_guard import check_can_prepare

from .base import ToolContext, ToolSpec, obj
from .schemas import (ClassSessionsInput, PrepareClassBookingInput, PrepareFloristOrderInput,
                      SearchCatalogInput)


def search_florist_catalog(ctx: ToolContext, inp: SearchCatalogInput) -> dict:
    items = florist_service.search_catalog(inp.kind, inp.query)
    result = {"ok": True, "kind": inp.kind, "count": len(items), "items": items}
    if not items and inp.query:
        result["hint"] = "No match for that query; retry without a query to see everything."
    return result


def get_class_sessions(ctx: ToolContext, inp: ClassSessionsInput) -> dict:
    return {"ok": True, **florist_service.get_class_sessions(inp.class_id)}


def prepare_florist_order(ctx: ToolContext, inp: PrepareFloristOrderInput) -> dict:
    check_can_prepare(ctx.state, max_pending=ctx.max_pending_bookings)
    hold = florist_service.hold_product_order(
        items=[i.model_dump() for i in inp.items], customer_name=inp.customer_name,
        customer_phone=inp.customer_phone, customer_email=inp.customer_email or "",
        fulfillment=inp.fulfillment, fulfillment_date=inp.fulfillment_date,
        delivery_address=inp.delivery_address or "", card_message=inp.card_message or "")
    pending = ctx.state.add_pending(kind="florist_order", provider_reference=hold["reference"],
                                    summary=hold, expires_at=hold["hold_expires_at"])
    return {"ok": True, "status": "held_awaiting_user_confirmation",
            "confirmation_token": pending.token, "summary": hold,
            "next_action": "Show this summary (items, date, fulfillment, total) to the user and "
                           "ask them to confirm before calling confirm_booking."}


def prepare_class_booking(ctx: ToolContext, inp: PrepareClassBookingInput) -> dict:
    check_can_prepare(ctx.state, max_pending=ctx.max_pending_bookings)
    hold = florist_service.hold_class_booking(
        session_id=inp.session_id, seats=inp.seats, customer_name=inp.customer_name,
        customer_phone=inp.customer_phone, customer_email=inp.customer_email or "")
    pending = ctx.state.add_pending(kind="class_booking", provider_reference=hold["reference"],
                                    summary=hold, expires_at=hold["hold_expires_at"])
    return {"ok": True, "status": "held_awaiting_user_confirmation",
            "confirmation_token": pending.token, "summary": hold,
            "next_action": "Show this summary to the user and ask them to confirm before "
                           "calling confirm_booking."}


SPECS = [
    ToolSpec(
        name="search_florist_catalog",
        description=(
            "Search the florist's live catalog. kind='product' returns bouquets, "
            "arrangements and plants with price and available quantity; kind='class' returns "
            "flower workshops with upcoming sessions and seats left. Call this before "
            "recommending or ordering anything, and to suggest alternatives when something "
            "is out of stock."),
        input_schema=obj({
            "kind": {"type": "string", "enum": ["product", "class"]},
            "query": {"type": "string",
                      "description": "Optional keywords, e.g. 'roses' or 'ikebana'."},
        }, ["kind"]),
        input_model=SearchCatalogInput, handler=search_florist_catalog),
    ToolSpec(
        name="get_class_sessions",
        description=("Get a workshop's upcoming sessions with real-time seats left. Call "
                     "this before offering a session or when the user asks about dates."),
        input_schema=obj({"class_id": {"type": "integer"}}, ["class_id"]),
        input_model=ClassSessionsInput, handler=get_class_sessions),
    ToolSpec(
        name="prepare_florist_order",
        description=(
            "Validate a flower/plant order and hold the stock. Call only when you know the "
            "items and quantities, delivery or pickup, the date, the delivery address (for "
            "delivery), the customer's name and phone. Delivery adds a Rs 150 fee. Returns a "
            "summary with the total and a confirmation_token; it does NOT place the order. "
            "Get explicit user confirmation, then call confirm_booking."),
        input_schema=obj({
            "items": {"type": "array", "items": obj({
                "product_id": {"type": "integer"},
                "quantity": {"type": "integer"},
            }, ["product_id", "quantity"])},
            "fulfillment": {"type": "string", "enum": ["delivery", "pickup"]},
            "fulfillment_date": {"type": "string", "format": "date",
                                 "description": "Delivery/pickup date, YYYY-MM-DD."},
            "delivery_address": {"type": "string",
                                 "description": "Full address; required for delivery."},
            "customer_name": {"type": "string"},
            "customer_phone": {"type": "string"},
            "customer_email": {"type": "string"},
            "card_message": {"type": "string", "description": "Optional gift card text."},
        }, ["items", "fulfillment", "fulfillment_date", "customer_name", "customer_phone"]),
        input_model=PrepareFloristOrderInput, handler=prepare_florist_order, idempotent=False),
    ToolSpec(
        name="prepare_class_booking",
        description=(
            "Validate a workshop booking and hold the seats. Call only when you know the "
            "session_id (from get_class_sessions or search_florist_catalog), number of "
            "seats, the customer's name and phone. Returns a summary and a "
            "confirmation_token; it does NOT book. Get explicit user confirmation, then "
            "call confirm_booking."),
        input_schema=obj({
            "session_id": {"type": "integer"},
            "seats": {"type": "integer", "description": "1-6 seats."},
            "customer_name": {"type": "string"},
            "customer_phone": {"type": "string"},
            "customer_email": {"type": "string"},
        }, ["session_id", "seats", "customer_name", "customer_phone"]),
        input_model=PrepareClassBookingInput, handler=prepare_class_booking, idempotent=False),
]
