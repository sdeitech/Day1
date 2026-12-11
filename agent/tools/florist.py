"""Tools for the florist-shop order-management specialist."""


from agent import store

CATALOG = {
    "red roses bouquet": 1200,
    "mixed seasonal bouquet": 900,
    "white lily arrangement": 1500,
    "orchid pot": 1800,
    "sunflower bunch": 700,
}
STATUSES = ["placed", "preparing", "out for delivery", "delivered", "cancelled"]
TABLE = "orders"


def show_catalog() -> str:
    """List the flowers for sale with their price in rupees."""
    return "\n".join(f"- {name}: Rs {price}" for name, price in CATALOG.items())


def place_order(
    customer_name: str,
    phone: str,
    item: str,
    quantity: int,
    delivery_address: str,
    delivery_date: str,
    card_message: str = "",
) -> str:
    """Place a flower order.

    Args:
        customer_name: Customer's full name.
        phone: Customer's phone number.
        item: Exact item name from show_catalog.
        quantity: How many of the item.
        delivery_address: Full delivery address.
        delivery_date: Delivery date as YYYY-MM-DD.
        card_message: Optional message for the gift card.
    """
    item = item.lower().strip()
    if item not in CATALOG:
        return f"'{item}' is not in the catalog. Available: {', '.join(CATALOG)}."
    if quantity < 1:
        return "Quantity must be at least 1."
    rows = store.load(TABLE)
    order = {
        "id": store.next_id(rows, "ORD"),
        "customer_name": customer_name,
        "phone": phone,
        "item": item,
        "quantity": quantity,
        "total": CATALOG[item] * quantity,
        "delivery_address": delivery_address,
        "delivery_date": delivery_date,
        "card_message": card_message,
        "status": "placed",
    }
    rows.append(order)
    store.save(TABLE, rows)
    return f"Order {order['id']} placed: {quantity} x {item}, total Rs {order['total']}, delivery {delivery_date}."


def get_order(order_id: str) -> str:
    """Look up an order by id, e.g. ORD-0001."""
    for o in store.load(TABLE):
        if o["id"] == order_id:
            return "\n".join(f"{k}: {v}" for k, v in o.items())
    return f"No order {order_id}."


def list_orders(status: str = "") -> str:
    """List orders, optionally only those with a given status."""
    rows = [o for o in store.load(TABLE) if not status or o["status"] == status]
    if not rows:
        return "No matching orders."
    return "\n".join(f"{o['id']}: {o['quantity']} x {o['item']} for {o['customer_name']} ({o['status']})" for o in rows)


def update_order_status(order_id: str, status: str) -> str:
    """Change an order's status. One of: placed, preparing, out for delivery, delivered, cancelled."""
    if status not in STATUSES:
        return f"Unknown status. Use one of: {', '.join(STATUSES)}."
    rows = store.load(TABLE)
    for o in rows:
        if o["id"] == order_id:
            if o["status"] in ("delivered", "cancelled"):
                return f"{order_id} is already {o['status']} and can't change."
            o["status"] = status
            store.save(TABLE, rows)
            return f"{order_id} is now '{status}'."
    return f"No order {order_id}."


TOOLS = [show_catalog, place_order, get_order, list_orders, update_order_status]
