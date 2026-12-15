"""Florist tools: plain Python functions, wrapped as agent tools in agent_setup.py."""
from .db import get_conn
from .validators import check_phone, parse_date

DELIVERY_SLOTS = {"morning": "09:00-12:00", "afternoon": "12:00-16:00", "evening": "16:00-20:00"}
MAX_ORDERS_PER_SLOT = 3


def list_products(category: str = "") -> str:
    """List flowers/products with price and stock.

    Args:
        category: Optional filter: Bouquet, Arrangement, Plant, Basket or Combo. Empty = all.
    """
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM products WHERE category LIKE ? ORDER BY id", (f"%{category}%",)
        ).fetchall()
    if not rows:
        return f"No products in category '{category}'."
    return "\n".join(
        f"[{r['id']}] {r['name']} ({r['category']}) - Rs.{r['price']} | "
        + (f"{r['stock']} in stock" if r["stock"] else "OUT OF STOCK")
        for r in rows
    )


def check_delivery_slots(delivery_date: str) -> str:
    """Show which delivery slots (morning/afternoon/evening) still have capacity on a date.

    Args:
        delivery_date: Date in YYYY-MM-DD format.
    """
    day = parse_date(delivery_date)
    if isinstance(day, str):
        return day
    with get_conn() as conn:
        out = []
        for slot, hours in DELIVERY_SLOTS.items():
            n = conn.execute(
                "SELECT COUNT(*) FROM orders WHERE delivery_date=? AND delivery_slot=? AND status='CONFIRMED'",
                (day.isoformat(), slot),
            ).fetchone()[0]
            out.append(f"{slot} ({hours}): " + ("FULL" if n >= MAX_ORDERS_PER_SLOT else "available"))
    return f"Delivery on {day}: " + "; ".join(out)


def place_order(product_id: int, quantity: int, customer_name: str, phone: str,
                delivery_date: str, delivery_slot: str, address: str, card_message: str = "") -> str:
    """Place a florist order. Call ONLY after the user confirmed all details and the total.

    Args:
        product_id: Product id from list_products.
        quantity: Number of units (1 or more).
        customer_name: Name of the person ordering.
        phone: Contact number.
        delivery_date: Date in YYYY-MM-DD format.
        delivery_slot: morning, afternoon or evening.
        address: Full delivery address.
        card_message: Optional message for the greeting card.
    """
    day = parse_date(delivery_date)
    if isinstance(day, str):
        return day
    if err := check_phone(phone):
        return err
    slot = delivery_slot.strip().lower()
    if slot not in DELIVERY_SLOTS:
        return f"ERROR: slot must be one of {', '.join(DELIVERY_SLOTS)}."
    if quantity < 1:
        return "ERROR: quantity must be at least 1."
    if len(address.strip()) < 10:
        return "ERROR: address looks incomplete. Ask for the full address."
    with get_conn() as conn:
        p = conn.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
        if not p:
            return f"ERROR: no product with id {product_id}."
        if p["stock"] < quantity:
            return f"ERROR: only {p['stock']} of '{p['name']}' in stock."
        n = conn.execute(
            "SELECT COUNT(*) FROM orders WHERE delivery_date=? AND delivery_slot=? AND status='CONFIRMED'",
            (day.isoformat(), slot),
        ).fetchone()[0]
        if n >= MAX_ORDERS_PER_SLOT:
            return f"ERROR: the {slot} slot on {day} is full. Offer another slot."
        total = p["price"] * quantity
        cur = conn.execute(
            "INSERT INTO orders (customer_name, phone, product_id, quantity, delivery_date, delivery_slot, "
            "address, card_message, total) VALUES (?,?,?,?,?,?,?,?,?)",
            (customer_name.strip(), phone, product_id, quantity, day.isoformat(), slot,
             address.strip(), card_message, total),
        )
        conn.execute("UPDATE products SET stock = stock - ? WHERE id=?", (quantity, product_id))
    return (f"CONFIRMED. Order id ORD-{cur.lastrowid}: {quantity} x {p['name']} for {customer_name}, "
            f"delivery {day} {slot} ({DELIVERY_SLOTS[slot]}) to {address}. Total Rs.{total}.")


def track_order(order_id: int) -> str:
    """Get the status of a florist order.

    Args:
        order_id: Number part of the id, e.g. 3 for ORD-3.
    """
    with get_conn() as conn:
        r = conn.execute(
            "SELECT o.*, p.name AS product FROM orders o JOIN products p ON p.id=o.product_id WHERE o.id=?",
            (order_id,),
        ).fetchone()
    if not r:
        return f"ERROR: no order ORD-{order_id}."
    return (f"ORD-{r['id']}: {r['quantity']} x {r['product']} | {r['status']} | "
            f"delivery {r['delivery_date']} {r['delivery_slot']} | Rs.{r['total']}")


FLORIST_TOOLS = [list_products, check_delivery_slots, place_order, track_order]
