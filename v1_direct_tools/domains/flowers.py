"""Domain: flower shop orders."""
from datetime import date

import store
from domains.base import Domain, Tool, params, parse_date

# ---- mock data -------------------------------------------------------------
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


# ---- helpers ---------------------------------------------------------------
def _product(product_id: str) -> dict:
    for p in PRODUCTS:
        if p["id"].lower() == str(product_id).strip().lower():
            return p
    raise ValueError(f"No product with id '{product_id}'. Call search_flowers to get valid ids.")


def _in_stock(product: dict) -> int:
    sold = sum(r["quantity"] for r in store.list_records("flowers", product_id=product["id"], status="confirmed"))
    return max(product["stock"] - sold, 0)


def _open_slots(day: date) -> list[str]:
    return [slot for slot in DELIVERY_SLOTS
            if len(store.list_records("flowers", delivery_date=day.isoformat(),
                                      delivery_slot=slot, status="confirmed")) < ORDERS_PER_SLOT]


# ---- tools -------------------------------------------------------------------
def search_flowers(occasion: str = "", max_price_inr: int = 0) -> list[dict]:
    results = []
    for p in PRODUCTS:
        if occasion and not any(occasion.lower() in o or o in occasion.lower() for o in p["occasions"]):
            continue
        if max_price_inr and p["price_inr"] > int(max_price_inr):
            continue
        results.append({"id": p["id"], "name": p["name"], "price_inr": p["price_inr"],
                        "in_stock": _in_stock(p), "good_for": p["occasions"]})
    return results or [{"note": "Nothing matched; showing everything."}] + search_flowers()


def check_delivery(delivery_date: str) -> dict:
    day = parse_date(delivery_date)
    return {"date": day.isoformat(), "weekday": day.strftime("%A"),
            "open_slots": {s: DELIVERY_SLOTS[s] for s in _open_slots(day)},
            "delivery_fee_inr": DELIVERY_FEE_INR}


def place_order(product_id: str, quantity: int, recipient_name: str, delivery_address: str,
                delivery_date: str, delivery_slot: str, sender_phone: str, card_message: str = "") -> dict:
    product, day, quantity = _product(product_id), parse_date(delivery_date), int(quantity)
    slot = delivery_slot.strip().lower()
    if quantity < 1:
        raise ValueError("Quantity must be at least 1.")
    if quantity > _in_stock(product):
        raise ValueError(f"Only {_in_stock(product)} of '{product['name']}' in stock.")
    if slot not in _open_slots(day):
        raise ValueError(f"Slot '{delivery_slot}' is not available on {day.isoformat()}. Open: {_open_slots(day) or 'none'}.")
    record = store.add("flowers", "ORD", {
        "product_id": product["id"], "product": product["name"], "quantity": quantity,
        "recipient_name": recipient_name, "delivery_address": delivery_address,
        "delivery_date": day.isoformat(), "delivery_slot": slot, "sender_phone": sender_phone,
        "card_message": card_message,
        "total_inr": product["price_inr"] * quantity + DELIVERY_FEE_INR,
    })
    return {"ordered": True, "order": record}


def track_order(order_id: str) -> dict:
    record = store.get(order_id)
    if not record or record["domain"] != "flowers":
        raise ValueError(f"No order with id '{order_id}'.")
    if record["status"] == "confirmed" and record["delivery_date"] < date.today().isoformat():
        record = {**record, "status": "delivered"}
    return record


def cancel_order(order_id: str) -> dict:
    record = track_order(order_id)
    if record["status"] != "confirmed":
        return {"cancelled": False, "message": f"Order is already {record['status']}."}
    return {"cancelled": True, "order": store.update(order_id, status="cancelled")}


# ---- the domain ------------------------------------------------------------------
DOMAIN = Domain(
    key="flowers",
    name="Bloom & Petal Florist",
    icon="💐",
    welcome="Hello! Welcome to Bloom & Petal. Tell me the occasion and I'll help you pick flowers "
            "and arrange delivery. You can also track or cancel an order.",
    instructions="""You are the order assistant for Bloom & Petal Florist.
- Help the customer choose flowers with search_flowers (use the occasion and budget if they give one).
- If a product is out of stock (in_stock = 0), say so and suggest a similar one.
- To order you need: product, quantity, recipient name, delivery address, delivery date, delivery slot (morning/afternoon/evening) and the sender's phone. A card message is optional; offer it.
- Call check_delivery to confirm the date and slot are open.
- Before calling place_order, show a summary with the total (price x quantity + delivery fee) and ask the customer to confirm. Only order after they say yes.
- After ordering, tell them the order id.""",
    tools=[
        Tool("search_flowers", "Find flowers, optionally by occasion and maximum price. Shows stock.",
             params(occasion={"type": "string", "description": "e.g. birthday, anniversary, sympathy"},
                    max_price_inr={"type": "integer", "description": "Budget per item in INR, 0 = no limit"}),
             search_flowers),
        Tool("check_delivery", "Check which delivery slots are open on a date, and the delivery fee.",
             params(["delivery_date"], delivery_date={"type": "string", "description": "YYYY-MM-DD"}),
             check_delivery),
        Tool("place_order", "Place a flower order. Only call after the customer confirmed the summary.",
             params(["product_id", "quantity", "recipient_name", "delivery_address",
                     "delivery_date", "delivery_slot", "sender_phone"],
                    product_id={"type": "string", "description": "e.g. F1"},
                    quantity={"type": "integer"},
                    recipient_name={"type": "string"},
                    delivery_address={"type": "string"},
                    delivery_date={"type": "string", "description": "YYYY-MM-DD"},
                    delivery_slot={"type": "string", "enum": list(DELIVERY_SLOTS)},
                    sender_phone={"type": "string"},
                    card_message={"type": "string"}),
             place_order),
        Tool("track_order", "Get the status of an order by id.",
             params(["order_id"], order_id={"type": "string", "description": "e.g. ORD-0001"}),
             track_order),
        Tool("cancel_order", "Cancel an order by id. Confirm with the customer first.",
             params(["order_id"], order_id={"type": "string"}),
             cancel_order),
    ],
)
