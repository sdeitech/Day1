import secrets
import string
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.database import get_connection

STANDARD_SLOTS = [
    "09:00", "10:00", "11:00", "12:00",
    "14:00", "15:00", "16:00", "17:00",
]


def _gen_ref(prefix: str) -> str:
    chars = string.ascii_uppercase + string.digits
    code = "".join(secrets.choice(chars) for _ in range(6))
    return f"{prefix}-{code}"


def list_services(db_path: Optional[Path] = None) -> Dict[str, Any]:
    """List all wellness clinic services, providers, durations, and prices."""
    with get_connection(db_path) as conn:
        rows = conn.execute("SELECT name, provider, duration_min, price FROM services ORDER BY id").fetchall()
    return {"services": [dict(r) for r in rows]}


def check_availability(appt_date: str, service: Optional[str] = None, db_path: Optional[Path] = None) -> Dict[str, Any]:
    """Check available appointment time slots for a given YYYY-MM-DD date."""
    with get_connection(db_path) as conn:
        rows = conn.execute(
            "SELECT time_slot FROM appointments WHERE appt_date = ? AND status = 'confirmed'",
            (appt_date,),
        ).fetchall()
    taken = {r["time_slot"] for r in rows}
    free_slots = [s for s in STANDARD_SLOTS if s not in taken]
    return {
        "date": appt_date,
        "service": service,
        "available_slots": free_slots,
        "booked_slots": sorted(taken),
    }


def book_appointment(
    customer_name: str,
    phone: str,
    service: str,
    appt_date: str,
    time_slot: str,
    db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Book a wellness appointment for a customer at a free date and time_slot (HH:MM)."""
    with get_connection(db_path) as conn:
        svc = conn.execute(
            "SELECT name, provider, price FROM services WHERE LOWER(name) LIKE ?",
            (f"%{service.lower()}%",),
        ).fetchone()
        if not svc:
            return {"ok": False, "error": f"Unknown service '{service}'. Call list_services to see valid options."}

        conflict = conn.execute(
            "SELECT ref_id FROM appointments WHERE appt_date = ? AND time_slot = ? AND status = 'confirmed'",
            (appt_date, time_slot),
        ).fetchone()
        if conflict:
            avail = check_availability(appt_date, service, db_path=db_path)
            return {
                "ok": False,
                "error": f"Slot {time_slot} on {appt_date} is already booked.",
                "available_slots": avail["available_slots"],
            }

        ref_id = _gen_ref("APT")
        created_at = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """
            INSERT INTO appointments (ref_id, customer_name, phone, service, provider, appt_date, time_slot, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)
            """,
            (ref_id, customer_name.strip(), phone.strip(), svc["name"], svc["provider"], appt_date, time_slot, created_at),
        )
        conn.commit()
    return {
        "ok": True,
        "ref_id": ref_id,
        "customer_name": customer_name,
        "service": svc["name"],
        "provider": svc["provider"],
        "date": appt_date,
        "time_slot": time_slot,
        "status": "confirmed",
    }


def lookup_appointment(ref_id: str, db_path: Optional[Path] = None) -> Dict[str, Any]:
    """Look up an existing appointment by its reference ID (e.g. APT-XXXXXX)."""
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM appointments WHERE UPPER(ref_id) = UPPER(?)", (ref_id.strip(),)).fetchone()
    if not row:
        return {"ok": False, "error": f"Appointment '{ref_id}' not found."}
    return {"ok": True, "appointment": dict(row)}


def reschedule_appointment(
    ref_id: str,
    new_date: str,
    new_time_slot: str,
    db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Reschedule an existing confirmed appointment to a new YYYY-MM-DD date and HH:MM slot."""
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM appointments WHERE UPPER(ref_id) = UPPER(?)", (ref_id.strip(),)).fetchone()
        if not row:
            return {"ok": False, "error": f"Appointment '{ref_id}' not found."}
        if row["status"] == "cancelled":
            return {"ok": False, "error": f"Appointment '{ref_id}' is already cancelled."}

        conflict = conn.execute(
            "SELECT ref_id FROM appointments WHERE appt_date = ? AND time_slot = ? AND status = 'confirmed' AND ref_id != ?",
            (new_date, new_time_slot, row["ref_id"]),
        ).fetchone()
        if conflict:
            return {"ok": False, "error": f"Slot {new_time_slot} on {new_date} is already taken."}

        conn.execute(
            "UPDATE appointments SET appt_date = ?, time_slot = ? WHERE ref_id = ?",
            (new_date, new_time_slot, row["ref_id"]),
        )
        conn.commit()
    return {
        "ok": True,
        "ref_id": row["ref_id"],
        "new_date": new_date,
        "new_time_slot": new_time_slot,
        "status": "confirmed",
    }


def cancel_appointment(ref_id: str, db_path: Optional[Path] = None) -> Dict[str, Any]:
    """Cancel an appointment by reference ID."""
    with get_connection(db_path) as conn:
        cur = conn.execute(
            "UPDATE appointments SET status = 'cancelled' WHERE UPPER(ref_id) = UPPER(?) AND status != 'cancelled'",
            (ref_id.strip(),),
        )
        conn.commit()
        if cur.rowcount == 0:
            return {"ok": False, "error": f"Appointment '{ref_id}' not found or already cancelled."}
    return {"ok": True, "ref_id": ref_id.upper(), "status": "cancelled"}


def search_catalog(query: str = "", db_path: Optional[Path] = None) -> Dict[str, Any]:
    """Search florist catalog items by name or category (or pass empty string to list all)."""
    with get_connection(db_path) as conn:
        if query.strip():
            rows = conn.execute(
                "SELECT name, category, price, in_stock FROM catalog WHERE LOWER(name) LIKE ? OR LOWER(category) LIKE ?",
                (f"%{query.lower()}%", f"%{query.lower()}%"),
            ).fetchall()
        else:
            rows = conn.execute("SELECT name, category, price, in_stock FROM catalog ORDER BY id").fetchall()
    return {"items": [dict(r) for r in rows]}


def place_order(
    customer_name: str,
    phone: str,
    item_name: str,
    quantity: int,
    delivery_address: str,
    delivery_date: str,
    db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Place a florist delivery order."""
    if quantity <= 0:
        return {"ok": False, "error": "Quantity must be at least 1."}
    with get_connection(db_path) as conn:
        item = conn.execute(
            "SELECT name, price, in_stock FROM catalog WHERE LOWER(name) LIKE ?",
            (f"%{item_name.lower()}%",),
        ).fetchone()
        if not item:
            return {"ok": False, "error": f"Item '{item_name}' not found in catalog. Call search_catalog."}
        if not item["in_stock"]:
            return {"ok": False, "error": f"Item '{item['name']}' is out of stock."}

        ref_id = _gen_ref("ORD")
        total = round(float(item["price"]) * quantity, 2)
        created_at = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """
            INSERT INTO orders (ref_id, customer_name, phone, item_name, quantity, delivery_address, delivery_date, total_price, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)
            """,
            (ref_id, customer_name.strip(), phone.strip(), item["name"], quantity, delivery_address.strip(), delivery_date, total, created_at),
        )
        conn.commit()
    return {
        "ok": True,
        "ref_id": ref_id,
        "customer_name": customer_name,
        "item_name": item["name"],
        "quantity": quantity,
        "total_price": total,
        "delivery_address": delivery_address,
        "delivery_date": delivery_date,
        "status": "confirmed",
    }


def lookup_order(ref_id: str, db_path: Optional[Path] = None) -> Dict[str, Any]:
    """Look up an existing florist order by reference ID (e.g. ORD-XXXXXX)."""
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM orders WHERE UPPER(ref_id) = UPPER(?)", (ref_id.strip(),)).fetchone()
    if not row:
        return {"ok": False, "error": f"Order '{ref_id}' not found."}
    return {"ok": True, "order": dict(row)}


def cancel_order(ref_id: str, db_path: Optional[Path] = None) -> Dict[str, Any]:
    """Cancel a florist order by reference ID."""
    with get_connection(db_path) as conn:
        cur = conn.execute(
            "UPDATE orders SET status = 'cancelled' WHERE UPPER(ref_id) = UPPER(?) AND status != 'cancelled'",
            (ref_id.strip(),),
        )
        conn.commit()
        if cur.rowcount == 0:
            return {"ok": False, "error": f"Order '{ref_id}' not found or already cancelled."}
    return {"ok": True, "ref_id": ref_id.upper(), "status": "cancelled"}


def list_all_dashboard_data(db_path: Optional[Path] = None) -> Dict[str, List[Dict[str, Any]]]:
    with get_connection(db_path) as conn:
        appts = [
            dict(r)
            for r in conn.execute("SELECT * FROM appointments ORDER BY created_at DESC").fetchall()
        ]
        orders = [
            dict(r)
            for r in conn.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()
        ]
    return {"appointments": appts, "orders": orders}

