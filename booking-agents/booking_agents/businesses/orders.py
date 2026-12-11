"""Order-taking agent for any business that sells from a catalog.

Works for florists, bakeries and cake shops, restaurants (takeaway/delivery),
sweet shops, grocery, gift shops, caterers and so on. The config lists the
products, optional add-ons, delivery areas and fees, time slots, lead time and
payment methods.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Callable
from zoneinfo import ZoneInfo

from ..agent import Business, Tool, ToolError
from ..store import Store, normalize_phone
from .common import GUARDRAILS, parse_date

PROMPT = """You are the order assistant for {name}, a {business_kind}.
You chat with customers on messaging apps or a website. Reply in English only, in short, friendly, plain sentences suited to a chat window. No markdown tables or headings.

What you do:
- Help customers choose, take {fulfil_words} orders, and look up or cancel existing orders.
- Always use the tools for products, prices, delivery areas and orders. Never invent a product, price, fee or order id.
- If a customer is unsure, ask the occasion or need and budget, and suggest two or three matching items from the catalog.{addon_line}

Order steps:
1. Items and quantities{addon_short}.
2. {fulfil_step}
3. Date and time slot.
4. {message_step}Any special instructions.
5. Customer's own name and 10-digit phone, and payment method.
6. Read back the full order with the itemised total (items + delivery fee) and get a clear yes before calling place_order.
7. After placing it, share the order id and total, and say the business will contact them if anything changes.

For cancellations or order status, ask for the order id or the phone number used, and confirm before cancelling.
If a request is outside what the catalog or rules allow (custom or bulk orders, an unlisted area), note it as an enquiry or give the phone number: {phone}.
{extra}""" + GUARDRAILS + """
Business: {name}, {address}. Phone {phone}.
"""


def build(config_path: str | Path, store: Store, now: Callable[[], datetime] | None = None) -> Business:
    cfg = json.loads(Path(config_path).read_text())
    key, tz = cfg["key"], ZoneInfo(cfg.get("timezone", "Asia/Kolkata"))
    add_ons = cfg.get("add_ons", [])
    products = {p["id"]: p for p in cfg["products"] + add_ons}
    areas = {a["area"].lower(): a for a in cfg.get("delivery_areas", [])}
    slots = cfg.get("time_slots") or cfg.get("delivery_slots") or []
    fulfilment_opts = cfg.get("fulfilment", ["delivery", "pickup"] if areas else ["pickup"])
    payment_methods = cfg.get("payment_methods", ["cash", "upi"])
    lead = float(cfg.get("min_lead_hours", 2))
    window = int(cfg.get("order_window_days", 30))
    currency = cfg.get("currency", "INR")
    _now = now or (lambda: datetime.now(tz))

    def slot_ok(day: date, slot: str) -> None:
        if slot not in slots:
            raise ToolError(f"Slot must be one of: {', '.join(slots)}.")
        now = _now()
        start = datetime.combine(day, datetime.strptime(slot.split("-")[0].strip(), "%H:%M").time(), tz)
        if start < now + timedelta(hours=lead):
            raise ToolError(f"Orders need at least {lead:g} hours notice; that slot is too soon. Offer a later slot or date.")
        if day > now.date() + timedelta(days=window):
            raise ToolError(f"Orders can be placed up to {window} days ahead.")

    def area(name: str) -> dict:
        a = areas.get(name.strip().lower())
        if not a:
            msg = f"We don't deliver to '{name}'. Delivery areas: {', '.join(x['area'] for x in cfg.get('delivery_areas', []))}."
            if "pickup" in fulfilment_opts:
                msg += " Pickup is also possible."
            raise ToolError(msg)
        return a

    def owned(order_id: str, phone: str) -> dict:
        rec = store.get_record(key, order_id)
        if not rec or rec["kind"] != "order" or rec["phone"] != normalize_phone(phone):
            raise ToolError("No order found with that id and phone number.")
        return rec

    # ---- tool handlers --------------------------------------------------
    def get_catalog() -> dict:
        out = {k: cfg[k] for k in ("name", "business_kind", "address", "phone", "about") if cfg.get(k)}
        out.update({"currency": currency, "products": cfg["products"], "add_ons": add_ons,
                    "fulfilment_options": fulfilment_opts, "delivery_areas": cfg.get("delivery_areas", []),
                    "time_slots": slots, "min_lead_hours": lead, "payment_methods": payment_methods})
        return out

    def check_delivery(area_name: str, date: str, slot: str) -> dict:
        if "delivery" not in fulfilment_opts:
            raise ToolError("This business does not deliver; pickup only.")
        day = parse_date(date)
        a = area(area_name)
        slot_ok(day, slot)
        return {"available": True, "area": a["area"], "delivery_fee": a.get("fee", 0), "date": day.isoformat(), "slot": slot}

    def place_order(items: list[dict], fulfilment: str, delivery_area: str, address: str,
                    recipient_name: str, recipient_phone: str, date: str, slot: str,
                    card_message: str, notes: str, customer_name: str, customer_phone: str,
                    payment_method: str) -> dict:
        if not items:
            raise ToolError("Order has no items.")
        if len(normalize_phone(customer_phone)) != 10:
            raise ToolError("Customer phone must have 10 digits.")
        if payment_method not in payment_methods:
            raise ToolError(f"Payment method must be one of: {', '.join(payment_methods)}.")
        if fulfilment not in fulfilment_opts:
            raise ToolError(f"Fulfilment must be one of: {', '.join(fulfilment_opts)}.")
        day = parse_date(date)
        slot_ok(day, slot)
        lines, subtotal = [], 0
        for it in items:
            p = products.get(it["product_id"])
            if not p:
                raise ToolError(f"Unknown product_id '{it['product_id']}'.")
            qty = int(it["quantity"])
            if qty < 1:
                raise ToolError("Quantity must be at least 1.")
            lines.append({"product_id": p["id"], "name": p["name"], "quantity": qty,
                          "unit_price": p["price"], "line_total": p["price"] * qty})
            subtotal += p["price"] * qty
        if subtotal < cfg.get("min_order_value", 0):
            raise ToolError(f"Minimum order value is {cfg['min_order_value']} {currency}.")
        if fulfilment == "delivery":
            a = area(delivery_area)
            if not address.strip() or not recipient_name.strip() or len(normalize_phone(recipient_phone)) != 10:
                raise ToolError("Delivery needs full address, recipient name and a 10-digit recipient phone.")
            fee, area_label = a.get("fee", 0), a["area"]
        else:
            fee, area_label = 0, ""
        rec = store.create_record(key, "order", customer_phone, {
            "items": lines, "subtotal": subtotal, "delivery_fee": fee, "total": subtotal + fee,
            "currency": currency, "fulfilment": fulfilment, "delivery_area": area_label,
            "address": address.strip(), "recipient_name": recipient_name.strip(),
            "recipient_phone": normalize_phone(recipient_phone), "date": day.isoformat(), "slot": slot,
            "card_message": card_message.strip(), "notes": notes.strip(),
            "customer_name": customer_name.strip(), "payment_method": payment_method,
        })
        return {"order_id": rec["id"], "status": rec["status"], **rec["data"]}

    def find_orders(phone: str) -> dict:
        recs = store.find_records(key, phone=phone, kind="order", limit=10)
        return {"orders": [{"order_id": r["id"], "status": r["status"], **r["data"]} for r in recs]}

    def cancel_order(order_id: str, phone: str) -> dict:
        rec = owned(order_id, phone)
        if rec["status"] != "confirmed":
            raise ToolError(f"Order is {rec['status']} and cannot be cancelled.")
        rec = store.update_record(key, rec["id"], status="cancelled")
        return {"order_id": rec["id"], "status": rec["status"], "total": rec["data"]["total"]}

    s = lambda **props: {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}
    STR = {"type": "string"}
    item = {"type": "object", "properties": {"product_id": STR, "quantity": {"type": "integer"}},
            "required": ["product_id", "quantity"], "additionalProperties": False}
    tools = [
        Tool("get_catalog", "Get products, add-ons, prices, delivery or pickup options, delivery areas and fees, time slots, lead time and payment methods.",
             s(), get_catalog),
        Tool("place_order", "Place a confirmed order. Only call after the customer confirmed the read-back. "
             "For pickup, pass empty strings for delivery_area, address, recipient_name and recipient_phone, and use slot as the pickup window. "
             "Pass empty strings for card_message or notes if none.",
             s(items={"type": "array", "items": item},
               fulfilment={"type": "string", "enum": fulfilment_opts},
               delivery_area=STR, address=STR, recipient_name=STR, recipient_phone=STR,
               date={"type": "string", "description": "YYYY-MM-DD"}, slot={"type": "string", "description": "One of time_slots"},
               card_message={"type": "string", "description": "Gift or cake message, empty if none"}, notes=STR, customer_name=STR,
               customer_phone={"type": "string", "description": "10-digit mobile number"},
               payment_method={"type": "string", "enum": payment_methods}), place_order),
        Tool("find_orders", "Find recent orders placed with a phone number.", s(phone=STR), find_orders),
        Tool("cancel_order", "Cancel an order. Needs the matching phone number. Only call after the customer confirms.",
             s(order_id=STR, phone=STR), cancel_order),
    ]
    if "delivery" in fulfilment_opts:
        tools.insert(1, Tool("check_delivery", "Check that an area, date and slot can be served, and get the delivery fee.",
                             s(area_name=STR, date={"type": "string", "description": "YYYY-MM-DD"},
                               slot={"type": "string", "description": "One of time_slots"}), check_delivery))
    delivers = "delivery" in fulfilment_opts
    prompt = PROMPT.format(
        name=cfg["name"], business_kind=cfg.get("business_kind", "shop"), address=cfg.get("address", ""),
        phone=cfg.get("phone", ""),
        fulfil_words=" or ".join(fulfilment_opts),
        addon_line=" Mention add-ons once, without pushing." if add_ons else "",
        addon_short=" (and any add-ons)" if add_ons else "",
        fulfil_step=("Delivery or pickup. For delivery: area, full address, recipient name and recipient phone. "
                     "Call check_delivery for the area, date and slot." if delivers else "Pickup from the shop."),
        message_step=(cfg.get("message_label", "Card message") + " (optional; ask once). ") if cfg.get("ask_message", True) else "",
        extra=("\nBusiness-specific notes:\n" + cfg["extra_instructions"] + "\n") if cfg.get("extra_instructions") else "",
        topic=f"orders and information about {cfg['name']}",
    )
    return Business(key=key, kind="orders", name=cfg["name"], timezone=str(tz), system_prompt=prompt, tools=tools)
