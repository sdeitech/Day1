"""Tools used by the Shop agent."""
import uuid
from datetime import datetime

from langchain_core.tools import tool
from pydantic import BaseModel, Field

from . import data


class OrderItem(BaseModel):
    sku: str = Field(description="Product SKU, e.g. P100")
    quantity: int = Field(gt=0, description="Number of units")


@tool
def search_products(query: str = "", category: str = "") -> list[dict]:
    """Search the shop catalogue by name keyword and/or category
    (electronics, clothing, grocery). Empty arguments list everything."""
    items = list(data.PRODUCTS.values())
    if query:
        q = query.lower()
        items = [p for p in items if q in p["name"].lower() or q in p["category"]]
    if category:
        items = [p for p in items if p["category"] == category.lower()]
    return items


def _price(items: list[OrderItem]) -> dict:
    lines, subtotal = [], 0
    for it in items:
        p = data.PRODUCTS.get(it.sku)
        if not p:
            return {"error": f"Unknown SKU '{it.sku}'."}
        if it.quantity > p["stock"]:
            return {"error": f"Only {p['stock']} units of {p['name']} in stock."}
        total = p["price"] * it.quantity
        subtotal += total
        lines.append({"sku": it.sku, "name": p["name"], "qty": it.quantity,
                      "unit_price": p["price"], "line_total": total})
    delivery = 0 if subtotal >= data.FREE_DELIVERY_ABOVE else data.DELIVERY_FEE
    return {"lines": lines, "subtotal": subtotal, "delivery_fee": delivery,
            "grand_total": subtotal + delivery}


@tool
def get_quote(items: list[OrderItem]) -> dict:
    """Price a cart (list of sku + quantity) incl. delivery fee, without placing an order."""
    return _price(items)


@tool
def place_order(items: list[OrderItem], customer_name: str, phone: str,
                delivery_address: str, payment_method: str = "COD") -> dict:
    """Place a shop order. payment_method: COD, UPI or CARD. Get a quote first."""
    quote = _price(items)
    if "error" in quote:
        return quote
    for it in items:
        data.PRODUCTS[it.sku]["stock"] -= it.quantity
    order_id = "ORD-" + uuid.uuid4().hex[:6].upper()
    data.ORDERS[order_id] = {
        "order_id": order_id, **quote, "customer_name": customer_name, "phone": phone,
        "delivery_address": delivery_address, "payment_method": payment_method.upper(),
        "status": "CONFIRMED", "placed_at": datetime.now().isoformat(timespec="seconds"),
    }
    return data.ORDERS[order_id]


@tool
def get_order_status(order_id: str) -> dict:
    """Look up an order by its ID (e.g. ORD-1A2B3C)."""
    return data.ORDERS.get(order_id) or {"error": f"Order '{order_id}' not found."}


@tool
def cancel_order(order_id: str) -> dict:
    """Cancel a confirmed order and restock its items."""
    order = data.ORDERS.get(order_id)
    if not order:
        return {"error": f"Order '{order_id}' not found."}
    if order["status"] != "CONFIRMED":
        return {"error": f"Order is {order['status']} and cannot be cancelled."}
    for line in order["lines"]:
        data.PRODUCTS[line["sku"]]["stock"] += line["qty"]
    order["status"] = "CANCELLED"
    return order


SHOP_TOOLS = [search_products, get_quote, place_order, get_order_status, cancel_order]
