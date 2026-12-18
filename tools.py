"""Tools = the agent's "body". Each tool has a JSON schema (what Claude sees)
and a Python function (what actually runs against the database).

Two tool sets, one per runtime environment: CLINIC_TOOLS and FLORIST_TOOLS.
"""
import json
from datetime import date

from db import connect


class ToolError(Exception):
    """Raised for bad input; the message is sent back to Claude as an error result."""


def _valid_future_date(value: str) -> str:
    try:
        d = date.fromisoformat(value)
    except ValueError:
        raise ToolError(f"'{value}' is not a valid date. Use YYYY-MM-DD.")
    if d < date.today():
        raise ToolError(f"{value} is in the past. Pick today or a later date.")
    return d.isoformat()


_PLACEHOLDERS = {"", "unknown", "n/a", "na", "none", "user", "customer", "patient", "name", "test"}


def _require_contact(name: str, phone: str) -> None:
    """Stop the model from booking with made-up or placeholder details."""
    if name.strip().lower() in _PLACEHOLDERS:
        raise ToolError("Customer name is missing. Ask the user for their name.")
    digits = sum(c.isdigit() for c in phone)
    if digits < 10 or "x" in phone.lower() or len(set(c for c in phone if c.isdigit())) == 1:
        raise ToolError("Phone number is missing or invalid. Ask the user for a valid 10-digit phone number.")


# ---------------------------------------------------------------- clinic tools

def list_doctors(specialty: str = "") -> dict:
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, name, specialty, fee FROM doctors WHERE specialty LIKE ? ORDER BY id",
            (f"%{specialty}%",),
        ).fetchall()
    return {"doctors": [dict(r) for r in rows]}


def get_available_slots(date: str, doctor_id: int = 0) -> dict:
    day = _valid_future_date(date)
    sql = (
        "SELECT d.id AS doctor_id, d.name AS doctor, d.specialty, "
        "GROUP_CONCAT(s.slot_time, ', ') AS free_times "
        "FROM slots s JOIN doctors d ON d.id = s.doctor_id "
        "WHERE s.slot_date = ? AND s.is_booked = 0"
    )
    params = [day]
    if doctor_id:
        sql += " AND d.id = ?"
        params.append(doctor_id)
    with connect() as conn:
        rows = conn.execute(sql + " GROUP BY d.id ORDER BY d.id", params).fetchall()
    if not rows:
        return {"date": day, "available": [], "note": "No free slots (clinic is closed on Sundays)."}
    # Compact, one line per doctor: easier for small models to read correctly.
    return {"date": day, "available": [dict(r) for r in rows]}


def book_appointment(patient_name: str, phone: str, doctor_id: int, date: str, time: str,
                     reason: str = "") -> dict:
    day = _valid_future_date(date)
    _require_contact(patient_name, phone)
    with connect() as conn:
        slot = conn.execute(
            "SELECT s.id, s.is_booked, d.name, d.fee FROM slots s JOIN doctors d ON d.id = s.doctor_id "
            "WHERE s.doctor_id = ? AND s.slot_date = ? AND s.slot_time = ?",
            (doctor_id, day, time),
        ).fetchone()
        if slot is None:
            doctor = conn.execute("SELECT id FROM doctors WHERE id = ?", (doctor_id,)).fetchone()
            if doctor is None:
                ids = ", ".join(f"{r['id']}={r['name']} ({r['specialty']})"
                                for r in conn.execute("SELECT * FROM doctors"))
                raise ToolError(f"doctor_id {doctor_id} does not exist. Valid doctors: {ids}.")
            free = [r[0] for r in conn.execute(
                "SELECT slot_time FROM slots WHERE doctor_id = ? AND slot_date = ? AND is_booked = 0 "
                "ORDER BY slot_time", (doctor_id, day))]
            raise ToolError(f"No slot at {time} on {day} for this doctor. "
                            f"Free times that day: {', '.join(free) or 'none'}.")
        if slot["is_booked"]:
            raise ToolError("That slot was just taken. Offer the patient another slot.")
        conn.execute("UPDATE slots SET is_booked = 1 WHERE id = ?", (slot["id"],))
        cur = conn.execute(
            "INSERT INTO appointments (slot_id, patient_name, phone, reason) VALUES (?, ?, ?, ?)",
            (slot["id"], patient_name, phone, reason),
        )
    return {
        "booking_id": f"APT-{cur.lastrowid:04d}",
        "status": "confirmed",
        "doctor": slot["name"],
        "date": day,
        "time": time,
        "fee": slot["fee"],
        "patient_name": patient_name,
    }


def _appointment_id(booking_id: str) -> int:
    try:
        return int(booking_id.upper().replace("APT-", ""))
    except ValueError:
        raise ToolError(f"'{booking_id}' is not a valid booking id (expected APT-0001).")


def get_appointment(booking_id: str) -> dict:
    with connect() as conn:
        row = conn.execute(
            "SELECT a.id, a.patient_name, a.phone, a.reason, a.status, s.slot_date, s.slot_time, d.name "
            "FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = s.doctor_id "
            "WHERE a.id = ?",
            (_appointment_id(booking_id),),
        ).fetchone()
    if row is None:
        raise ToolError(f"No appointment {booking_id}.")
    return {
        "booking_id": f"APT-{row['id']:04d}", "status": row["status"], "doctor": row["name"],
        "date": row["slot_date"], "time": row["slot_time"],
        "patient_name": row["patient_name"], "reason": row["reason"],
    }


def cancel_appointment(booking_id: str) -> dict:
    appt_id = _appointment_id(booking_id)
    with connect() as conn:
        row = conn.execute("SELECT slot_id, status FROM appointments WHERE id = ?", (appt_id,)).fetchone()
        if row is None:
            raise ToolError(f"No appointment {booking_id}.")
        if row["status"] == "cancelled":
            return {"booking_id": booking_id, "status": "already cancelled"}
        conn.execute("UPDATE appointments SET status = 'cancelled' WHERE id = ?", (appt_id,))
        conn.execute("UPDATE slots SET is_booked = 0 WHERE id = ?", (row["slot_id"],))
    return {"booking_id": booking_id, "status": "cancelled"}


# --------------------------------------------------------------- florist tools

def list_products(category: str = "") -> dict:
    with connect() as conn:
        rows = conn.execute(
            "SELECT id AS product_id, name, category, price, stock FROM products "
            "WHERE category LIKE ? ORDER BY id",
            (f"%{category}%",),
        ).fetchall()
    return {"products": [dict(r) for r in rows], "currency": "INR"}


def place_order(customer_name: str, phone: str, items: list, delivery_date: str, address: str,
                card_message: str = "") -> dict:
    day = _valid_future_date(delivery_date)
    _require_contact(customer_name, phone)
    if len(address.strip()) < 10:
        raise ToolError("Delivery address is missing or incomplete. Ask the user for the full address.")
    if not items:
        raise ToolError("The order has no items.")
    with connect() as conn:
        lines, total = [], 0
        for item in items:
            qty = int(item["quantity"])
            if qty < 1:
                raise ToolError("Quantity must be at least 1.")
            p = conn.execute("SELECT * FROM products WHERE id = ?", (item["product_id"],)).fetchone()
            if p is None:
                raise ToolError(f"Unknown product_id {item['product_id']}. Check list_products.")
            if p["stock"] < qty:
                raise ToolError(f"Only {p['stock']} of '{p['name']}' in stock; {qty} requested.")
            lines.append((p, qty))
            total += p["price"] * qty
        cur = conn.execute(
            "INSERT INTO orders (customer_name, phone, delivery_date, address, card_message, total) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (customer_name, phone, day, address, card_message, total),
        )
        order_id = cur.lastrowid
        for p, qty in lines:
            conn.execute("UPDATE products SET stock = stock - ? WHERE id = ?", (qty, p["id"]))
            conn.execute(
                "INSERT INTO order_items (order_id, product_id, quantity, unit_price) VALUES (?, ?, ?, ?)",
                (order_id, p["id"], qty, p["price"]),
            )
    return {
        "order_id": f"ORD-{order_id:04d}",
        "status": "confirmed",
        "items": [{"name": p["name"], "quantity": q, "unit_price": p["price"]} for p, q in lines],
        "total": total,
        "currency": "INR",
        "delivery_date": day,
        "address": address,
    }


def get_order(order_id: str) -> dict:
    try:
        oid = int(order_id.upper().replace("ORD-", ""))
    except ValueError:
        raise ToolError(f"'{order_id}' is not a valid order id (expected ORD-0001).")
    with connect() as conn:
        o = conn.execute("SELECT * FROM orders WHERE id = ?", (oid,)).fetchone()
        if o is None:
            raise ToolError(f"No order {order_id}.")
        items = conn.execute(
            "SELECT p.name, oi.quantity, oi.unit_price FROM order_items oi "
            "JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?",
            (oid,),
        ).fetchall()
    return {
        "order_id": f"ORD-{oid:04d}", "status": o["status"], "customer_name": o["customer_name"],
        "delivery_date": o["delivery_date"], "address": o["address"], "total": o["total"],
        "items": [dict(i) for i in items],
    }


# ------------------------------------------------------- schemas Claude sees

def _tool(name, description, properties, required):
    return {
        "name": name,
        "description": description,
        "strict": True,
        "input_schema": {
            "type": "object",
            "properties": properties,
            "required": required,
            "additionalProperties": False,
        },
    }


_DATE = {"type": "string", "description": "Date in YYYY-MM-DD format."}
_PHONE = {"type": "string", "description": "Customer's contact phone number."}

CLINIC_TOOLS = [
    _tool("list_doctors", "List clinic doctors with their id, specialty and consultation fee. "
          "Pass an empty string to list all.",
          {"specialty": {"type": "string", "description": "Filter text, e.g. 'Dentist', or ''."}},
          ["specialty"]),
    _tool("get_available_slots", "Get free appointment slots on a date, optionally for one doctor.",
          {"date": _DATE, "doctor_id": {"type": "integer", "description": "Doctor id, or 0 for all doctors."}},
          ["date", "doctor_id"]),
    _tool("book_appointment", "Book an appointment. Only call this once you have every required "
          "detail from the patient and they have confirmed the slot.",
          {"patient_name": {"type": "string"}, "phone": _PHONE,
           "doctor_id": {"type": "integer"}, "date": _DATE,
           "time": {"type": "string", "description": "Slot time in HH:MM 24h format, e.g. 15:00."},
           "reason": {"type": "string", "description": "Reason for visit, or '' if not given."}},
          ["patient_name", "phone", "doctor_id", "date", "time", "reason"]),
    _tool("get_appointment", "Look up an appointment by booking id (e.g. APT-0001).",
          {"booking_id": {"type": "string"}}, ["booking_id"]),
    _tool("cancel_appointment", "Cancel an appointment by booking id. Confirm with the patient first.",
          {"booking_id": {"type": "string"}}, ["booking_id"]),
]

FLORIST_TOOLS = [
    _tool("list_products", "List florist products with id, price (INR) and stock. "
          "Pass an empty string to list all.",
          {"category": {"type": "string",
                        "description": "bouquet, basket, plant, arrangement, or '' for all."}},
          ["category"]),
    _tool("place_order", "Place a flower order. Only call this once you have every required detail "
          "from the customer and they have confirmed the items and total.",
          {"customer_name": {"type": "string"}, "phone": _PHONE,
           "items": {"type": "array", "items": {
               "type": "object",
               "properties": {"product_id": {"type": "integer"}, "quantity": {"type": "integer"}},
               "required": ["product_id", "quantity"], "additionalProperties": False}},
           "delivery_date": _DATE,
           "address": {"type": "string", "description": "Full delivery address."},
           "card_message": {"type": "string", "description": "Gift card message, or '' if none."}},
          ["customer_name", "phone", "items", "delivery_date", "address", "card_message"]),
    _tool("get_order", "Look up an order by order id (e.g. ORD-0001).",
          {"order_id": {"type": "string"}}, ["order_id"]),
]

FUNCTIONS = {
    "list_doctors": list_doctors,
    "get_available_slots": get_available_slots,
    "book_appointment": book_appointment,
    "get_appointment": get_appointment,
    "cancel_appointment": cancel_appointment,
    "list_products": list_products,
    "place_order": place_order,
    "get_order": get_order,
}


def run_tool(name: str, args: dict, allowed: list) -> tuple[str, bool]:
    """Execute a tool. Returns (json_result, is_error)."""
    schemas = {t["name"]: t["input_schema"] for t in allowed}
    if name not in schemas:
        return json.dumps({"error": f"Tool '{name}' is not available in this app."}), True
    try:
        # Small models sometimes send numbers as strings ("2"); coerce integer fields.
        args = dict(args)
        for key, spec in schemas[name]["properties"].items():
            if spec.get("type") == "integer" and isinstance(args.get(key), str):
                args[key] = int(args[key] or 0)
        return json.dumps(FUNCTIONS[name](**args)), False
    except ToolError as e:
        return json.dumps({"error": str(e)}), True
    except Exception as e:  # unexpected bug: report it to Claude instead of crashing the chat
        return json.dumps({"error": f"{type(e).__name__}: {e}"}), True
