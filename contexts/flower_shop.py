"""Flower shop ordering: product catalogue, stock and orders (in memory)."""

import itertools
from datetime import date, datetime, timedelta

from .base import BookingContext, Tool, ToolError, require

PRODUCTS = {
    "F1": {"name": "Red Rose Bouquet (12 stems)", "category": "bouquet", "price": 799, "stock": 10},
    "F2": {"name": "Mixed Tulip Bouquet", "category": "bouquet", "price": 999, "stock": 6},
    "F3": {"name": "White Lily Arrangement", "category": "arrangement", "price": 1299, "stock": 4},
    "F4": {"name": "Sunflower Basket", "category": "basket", "price": 899, "stock": 8},
    "F5": {"name": "Orchid in Ceramic Pot", "category": "plant", "price": 1499, "stock": 3},
    "F6": {"name": "Carnation Gift Box", "category": "gift box", "price": 649, "stock": 12},
}
CURRENCY = "INR"
DELIVERY_FEE = 99
MAX_DAYS_AHEAD = 30

_orders: dict[str, dict] = {}
_ids = itertools.count(5001)


def _product(product_id: str) -> dict:
    product = PRODUCTS.get(require(product_id, "product_id").upper())
    if not product:
        raise ToolError(f"Unknown product_id '{product_id}'. Call list_products first.")
    return product


def _quantity(value) -> int:
    try:
        qty = int(value)
    except (TypeError, ValueError):
        raise ToolError("quantity must be a whole number.")
    if qty < 1:
        raise ToolError("quantity must be at least 1.")
    return qty


def _delivery_date(value: str) -> date:
    try:
        day = datetime.strptime(require(value, "delivery_date"), "%Y-%m-%d").date()
    except ValueError:
        raise ToolError(f"Invalid date '{value}'. Use YYYY-MM-DD.")
    today = date.today()
    if day < today:
        raise ToolError("Delivery date is in the past.")
    if day > today + timedelta(days=MAX_DAYS_AHEAD):
        raise ToolError(f"We take orders only {MAX_DAYS_AHEAD} days ahead.")
    return day


def list_products(category: str | None = None) -> list[dict]:
    result = [{"product_id": k, **v, "currency": CURRENCY} for k, v in PRODUCTS.items()]
    if category:
        result = [p for p in result if category.lower() in p["category"]] or result
    return result


def check_stock(product_id: str, quantity: int) -> dict:
    product = _product(product_id)
    qty = _quantity(quantity)
    return {
        "product": product["name"],
        "requested": qty,
        "in_stock": product["stock"],
        "available": product["stock"] >= qty,
    }


def place_order(
    product_id: str,
    quantity: int,
    customer_name: str,
    phone: str,
    delivery_address: str,
    delivery_date: str,
    card_message: str = "",
) -> dict:
    product = _product(product_id)
    qty = _quantity(quantity)
    day = _delivery_date(delivery_date)
    if product["stock"] < qty:
        raise ToolError(f"Only {product['stock']} left of {product['name']}.")
    product["stock"] -= qty
    order_id = f"ORD-{next(_ids)}"
    _orders[order_id] = {
        "order_id": order_id,
        "product_id": product_id.upper(),
        "product": product["name"],
        "quantity": qty,
        "item_total": product["price"] * qty,
        "delivery_fee": DELIVERY_FEE,
        "grand_total": product["price"] * qty + DELIVERY_FEE,
        "currency": CURRENCY,
        "customer_name": require(customer_name, "customer_name"),
        "phone": require(phone, "phone"),
        "delivery_address": require(delivery_address, "delivery_address"),
        "delivery_date": day.isoformat(),
        "card_message": (card_message or "").strip(),
        "status": "confirmed",
    }
    return _orders[order_id]


def get_order(order_id: str) -> dict:
    order = _orders.get(require(order_id, "order_id").upper())
    if not order:
        raise ToolError(f"No order with id '{order_id}'.")
    return order


def cancel_order(order_id: str) -> dict:
    order = get_order(order_id)
    if order["status"] == "cancelled":
        raise ToolError("This order is already cancelled.")
    order["status"] = "cancelled"
    PRODUCTS[order["product_id"]]["stock"] += order["quantity"]
    return order


def _obj(properties: dict, required: list[str]) -> dict:
    return {"type": "object", "properties": properties, "required": required}


_STR = {"type": "string"}

TOOLS = [
    Tool(
        "list_products",
        f"List flowers for sale with price ({CURRENCY}) and stock. Optionally filter by category "
        "(bouquet, arrangement, basket, plant, gift box).",
        _obj({"category": {"type": "string", "description": "Optional category filter."}}, []),
        list_products,
    ),
    Tool(
        "check_stock",
        "Check whether a quantity of a product is in stock.",
        _obj({"product_id": _STR, "quantity": {"type": "integer", "minimum": 1}}, ["product_id", "quantity"]),
        check_stock,
    ),
    Tool(
        "place_order",
        "Place a flower order for delivery. Only call this after you have every required detail. "
        "The customer is asked to confirm before the order is placed.",
        _obj(
            {
                "product_id": _STR,
                "quantity": {"type": "integer", "minimum": 1},
                "customer_name": _STR,
                "phone": _STR,
                "delivery_address": _STR,
                "delivery_date": {"type": "string", "description": "YYYY-MM-DD"},
                "card_message": {"type": "string", "description": "Optional note for the gift card."},
            },
            ["product_id", "quantity", "customer_name", "phone", "delivery_address", "delivery_date"],
        ),
        place_order,
        needs_confirmation=True,
    ),
    Tool(
        "get_order",
        "Look up an existing order by its id (e.g. ORD-5001).",
        _obj({"order_id": _STR}, ["order_id"]),
        get_order,
    ),
    Tool(
        "cancel_order",
        "Cancel an existing order by its id. The customer is asked to confirm first.",
        _obj({"order_id": _STR}, ["order_id"]),
        cancel_order,
        needs_confirmation=True,
    ),
]


def build() -> BookingContext:
    today = date.today()
    return BookingContext(
        key="flowers",
        title="Bloom & Petal Flower Shop - Orders",
        greeting="Welcome to Bloom & Petal! Looking for flowers for someone special? I can help you pick and order.",
        system_prompt=(
            "You are the ordering assistant for Bloom & Petal flower shop.\n"
            f"Today is {today:%A, %Y-%m-%d}. Prices are in {CURRENCY}; delivery costs "
            f"{DELIVERY_FEE} {CURRENCY} per order. Orders can be scheduled up to {MAX_DAYS_AHEAD} days ahead.\n\n"
            "Help the customer choose, order, look up or cancel flowers:\n"
            "- Ask about the occasion and budget if they're unsure, and suggest products from list_products.\n"
            "- Collect: product, quantity, customer name, phone, delivery address, delivery date, "
            "and an optional card message. Ask for missing details one or two at a time; don't invent any.\n"
            "- Turn relative dates ('tomorrow', 'this Friday') into YYYY-MM-DD yourself.\n"
            "- Check stock before promising a quantity.\n"
            "- Before ordering, summarise the order with the total including delivery. Then call place_order.\n"
            "- After ordering, give the order id and total.\n"
            "Keep replies short and warm; this is a plain-text console, so don't use markdown."
        ),
        tools=TOOLS,
    )
