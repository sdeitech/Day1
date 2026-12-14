"""MCP server: Bloom & Petal Florist.

Same pattern as clinic_server.py: tools for the agent + a bookings://all resource for the host.
NOTE: never print() in an MCP stdio server. stdout carries the protocol messages.
"""
import json
from datetime import date
from typing import Literal

from mcp.server.mcpserver import MCPServer

from common import Store, ToolError, parse_date

mcp = MCPServer(
    name="Bloom & Petal Florist",
    instructions="""You are the order assistant for Bloom & Petal Florist.
- Help the customer choose flowers with search_flowers (use the occasion and budget if they give one).
- If a product is out of stock (in_stock = 0), say so and suggest a similar one.
- To order you need: product, quantity, recipient name, delivery address, delivery date, delivery slot (morning/afternoon/evening) and the sender's phone. A card message is optional; offer it.
- Call check_delivery to confirm the date and slot are open.
- Before calling place_order, show a summary with the total (price x quantity + delivery fee) and ask the customer to confirm. Only order after they say yes.
- After ordering, tell them the order id.""",
)
db = Store("flowers", id_prefix="ORD")

PRODUCTS = [
    {"id": "F1", "name": "Red Rose Bouquet (12 roses)", "price_inr": 899, "stock": 10,
     "occasions": ["love", "anniversary", "valentine", "apology"]},
    {"id": "F2", "name": "Mixed Lily Bouquet", "price_inr": 1199, "stock": 5,
     "occasions": ["birthday", "congratulations", "get well"]},
    {"id": "F3", "name": "Sunflower Bunch", "price_inr": 649, "stock": 8,
     "occasions": ["birthday", "friendship", "get well"]},
    {"id": "F4", "name": "White Orchid Pot", "price_inr": 1499, "stock": 3,
     "occasions": ["sympathy", "housewarming", "thank you"]},
    {"id": "F5", "name": "Pink Carnation Basket", "price_inr": 749, "stock": 0,  # out of stock on purpose
     "occasions": ["mother", "birthday", "thank you"]},
    {"id": "F6", "name": "Tulip Mix (10 stems)", "price_inr": 1099, "stock": 4,
     "occasions": ["birthday", "mother", "congratulations"]},
]
DELIVERY_FEE_INR = 99
DELIVERY_SLOTS = {"morning": "9am-12pm", "afternoon": "12pm-3pm", "evening": "3pm-7pm"}
ORDERS_PER_SLOT = 3


# ---- helpers --------------------------------------------------------------------
def _product(product_id: str) -> dict:
    for p in PRODUCTS:
        if p["id"].lower() == str(product_id).strip().lower():
            return p
    raise ToolError(f"No product with id '{product_id}'. Call search_flowers to get valid ids.")


def _in_stock(product: dict) -> int:
    sold = sum(r["quantity"] for r in db.find(product_id=product["id"], status="confirmed"))
    return max(product["stock"] - sold, 0)


def _open_slots(day: date) -> list[str]:
    return [slot for slot in DELIVERY_SLOTS
            if len(db.find(delivery_date=day.isoformat(), delivery_slot=slot, status="confirmed")) < ORDERS_PER_SLOT]


def _summary(p: dict) -> dict:
    return {"id": p["id"], "name": p["name"], "price_inr": p["price_inr"],
            "in_stock": _in_stock(p), "good_for": p["occasions"]}


# ---- tools ----------------------------------------------------------------------------
@mcp.tool()
def search_flowers(occasion: str = "", max_price_inr: int = 0) -> dict:
    """Find flowers, optionally by occasion and maximum price. Shows how many are in stock.

    Args:
        occasion: e.g. "birthday", "anniversary", "sympathy". Empty for any.
        max_price_inr: Budget per item in INR. 0 means no limit.
    """
    matches = [
        _summary(p) for p in PRODUCTS
        if (not occasion or any(occasion.lower() in o or o in occasion.lower() for o in p["occasions"]))
        and (not max_price_inr or p["price_inr"] <= max_price_inr)
    ]
    if not matches:
        return {"note": "Nothing matched; showing everything.", "flowers": [_summary(p) for p in PRODUCTS]}
    return {"flowers": matches}


@mcp.tool()
def check_delivery(delivery_date: str) -> dict:
    """Check which delivery slots are open on a date, and the delivery fee.

    Args:
        delivery_date: Date as YYYY-MM-DD.
    """
    day = parse_date(delivery_date)
    return {"date": day.isoformat(), "weekday": day.strftime("%A"),
            "open_slots": {s: DELIVERY_SLOTS[s] for s in _open_slots(day)},
            "delivery_fee_inr": DELIVERY_FEE_INR}


@mcp.tool()
def place_order(product_id: str, quantity: int, recipient_name: str, delivery_address: str,
                delivery_date: str, delivery_slot: Literal["morning", "afternoon", "evening"],
                sender_phone: str, card_message: str = "") -> dict:
    """Place a flower order. Only call this after the customer confirmed the summary.

    Args:
        product_id: Product id like "F1".
        quantity: How many.
        recipient_name: Who receives the flowers.
        delivery_address: Full delivery address.
        delivery_date: Date as YYYY-MM-DD.
        delivery_slot: morning, afternoon or evening.
        sender_phone: Customer's phone number.
        card_message: Optional message for the card.
    """
    product, day = _product(product_id), parse_date(delivery_date)
    if quantity < 1:
        raise ToolError("Quantity must be at least 1.")
    if quantity > _in_stock(product):
        raise ToolError(f"Only {_in_stock(product)} of '{product['name']}' in stock.")
    if delivery_slot not in _open_slots(day):
        raise ToolError(f"Slot '{delivery_slot}' is full on {day.isoformat()}. Open: {_open_slots(day) or 'none'}.")
    record = db.add({
        "product_id": product["id"], "product": product["name"], "quantity": quantity,
        "recipient_name": recipient_name, "delivery_address": delivery_address,
        "delivery_date": day.isoformat(), "delivery_slot": delivery_slot, "sender_phone": sender_phone,
        "card_message": card_message, "total_inr": product["price_inr"] * quantity + DELIVERY_FEE_INR,
    })
    return {"ordered": True, "order": record}


@mcp.tool()
def track_order(order_id: str) -> dict:
    """Get the status of an order by id.

    Args:
        order_id: Order id like "ORD-0001".
    """
    record = db.get(order_id)
    if not record:
        raise ToolError(f"No order with id '{order_id}'.")
    if record["status"] == "confirmed" and record["delivery_date"] < date.today().isoformat():
        record = {**record, "status": "delivered"}
    return record


@mcp.tool()
def cancel_order(order_id: str) -> dict:
    """Cancel an order by id. Confirm with the customer before calling this.

    Args:
        order_id: Order id like "ORD-0001".
    """
    record = track_order(order_id)
    if record["status"] != "confirmed":
        return {"cancelled": False, "message": f"Order is already {record['status']}."}
    return {"cancelled": True, "order": db.update(order_id, status="cancelled")}


@mcp.resource("bookings://all", name="All orders", mime_type="application/json")
def all_orders() -> str:
    return json.dumps(db.find(), ensure_ascii=False)


if __name__ == "__main__":
    mcp.run()
