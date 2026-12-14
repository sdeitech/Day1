import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from typing import Iterator

DEFAULT_DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "booking.db")

SEED_CLINIC_SLOTS = [
    ("2026-12-12", "10:00 AM"),
    ("2026-12-12", "02:00 PM"),
    ("2026-12-12", "04:30 PM"),
    ("2026-12-13", "09:30 AM"),
    ("2026-12-13", "11:00 AM"),
]

SEED_FLOWERS = [
    ("red roses", 25.0, 15),
    ("sunflowers", 18.0, 10),
    ("mixed lilies", 30.0, 8),
]


def _validate_date(date_str: str) -> str | None:
    """Validate YYYY-MM-DD format and return an error message if invalid."""
    try:
        datetime.strptime(date_str.strip(), "%Y-%m-%d")
        return None
    except ValueError:
        return f"Invalid date '{date_str}'. Expected format: YYYY-MM-DD."


class BookingStore:
    """SQLite-backed store for clinic appointments and flower shop orders."""

    def __init__(self, db_path: str = DEFAULT_DB_PATH) -> None:
        self.db_path = db_path
        self.init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init_db(self) -> None:
        """Create tables if missing and seed initial data when tables are empty."""
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS clinic_slots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    date TEXT NOT NULL,
                    time TEXT NOT NULL,
                    is_booked INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(date, time)
                );

                CREATE TABLE IF NOT EXISTS clinic_appointments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    patient_name TEXT NOT NULL,
                    date TEXT NOT NULL,
                    time TEXT NOT NULL,
                    reason TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'confirmed',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS flowers (
                    name TEXT PRIMARY KEY,
                    price REAL NOT NULL,
                    stock INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS flower_orders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    customer_name TEXT NOT NULL,
                    item_name TEXT NOT NULL,
                    quantity INTEGER NOT NULL,
                    delivery_date TEXT NOT NULL,
                    total_price REAL NOT NULL,
                    status TEXT NOT NULL DEFAULT 'confirmed',
                    created_at TEXT NOT NULL
                );
                """
            )

            slot_count = conn.execute("SELECT COUNT(*) FROM clinic_slots").fetchone()[0]
            if slot_count == 0:
                conn.executemany(
                    "INSERT INTO clinic_slots (date, time) VALUES (?, ?)",
                    SEED_CLINIC_SLOTS,
                )

            flower_count = conn.execute("SELECT COUNT(*) FROM flowers").fetchone()[0]
            if flower_count == 0:
                conn.executemany(
                    "INSERT INTO flowers (name, price, stock) VALUES (?, ?, ?)",
                    SEED_FLOWERS,
                )

    # --- Clinic Tools ---

    def check_clinic_slots(self, date: str) -> dict:
        """Check available clinic appointment times for a given date (YYYY-MM-DD)."""
        err = _validate_date(date)
        if err:
            return {"success": False, "error": err}

        clean_date = date.strip()
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT time FROM clinic_slots WHERE date = ? AND is_booked = 0 ORDER BY id",
                (clean_date,),
            ).fetchall()
        return {
            "success": True,
            "date": clean_date,
            "available_slots": [r["time"] for r in rows],
        }

    def book_clinic_appointment(
        self, patient_name: str, date: str, time: str, reason: str
    ) -> dict:
        """Book a clinic appointment after confirming availability and patient details."""
        if not patient_name.strip():
            return {"success": False, "error": "Patient name is required."}
        if not reason.strip():
            return {"success": False, "error": "Reason for visit is required."}
        err = _validate_date(date)
        if err:
            return {"success": False, "error": err}

        clean_date = date.strip()
        clean_time = time.strip()
        clean_name = patient_name.strip()
        clean_reason = reason.strip()

        with self._connect() as conn:
            cur = conn.execute(
                """
                UPDATE clinic_slots
                SET is_booked = 1
                WHERE date = ? AND time = ? AND is_booked = 0
                """,
                (clean_date, clean_time),
            )
            if cur.rowcount == 0:
                return {
                    "success": False,
                    "error": f"Slot '{clean_time}' on {clean_date} is not available.",
                }

            now = datetime.now().isoformat(timespec="seconds")
            insert_cur = conn.execute(
                """
                INSERT INTO clinic_appointments (patient_name, date, time, reason, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (clean_name, clean_date, clean_time, clean_reason, now),
            )
            booking_id = insert_cur.lastrowid

        return {
            "success": True,
            "booking": {
                "id": booking_id,
                "patient_name": clean_name,
                "date": clean_date,
                "time": clean_time,
                "reason": clean_reason,
                "status": "confirmed",
            },
        }

    def list_clinic_appointments(self, patient_name: str = "") -> dict:
        """List confirmed clinic appointments, optionally filtered by patient name."""
        with self._connect() as conn:
            if patient_name.strip():
                rows = conn.execute(
                    """
                    SELECT id, patient_name, date, time, reason, status
                    FROM clinic_appointments
                    WHERE LOWER(patient_name) = LOWER(?) AND status = 'confirmed'
                    ORDER BY id
                    """,
                    (patient_name.strip(),),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT id, patient_name, date, time, reason, status
                    FROM clinic_appointments
                    WHERE status = 'confirmed'
                    ORDER BY id
                    """
                ).fetchall()
        return {"success": True, "appointments": [dict(r) for r in rows]}

    def cancel_clinic_appointment(self, appointment_id: int) -> dict:
        """Cancel a confirmed clinic appointment by ID and free its time slot."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT date, time, status FROM clinic_appointments WHERE id = ?",
                (appointment_id,),
            ).fetchone()
            if not row:
                return {"success": False, "error": f"Appointment #{appointment_id} not found."}
            if row["status"] != "confirmed":
                return {
                    "success": False,
                    "error": f"Appointment #{appointment_id} is already {row['status']}.",
                }

            conn.execute(
                "UPDATE clinic_appointments SET status = 'cancelled' WHERE id = ?",
                (appointment_id,),
            )
            conn.execute(
                "UPDATE clinic_slots SET is_booked = 0 WHERE date = ? AND time = ?",
                (row["date"], row["time"]),
            )
        return {"success": True, "cancelled_id": appointment_id}

    # --- Flower Shop Tools ---

    def list_flowers(self) -> dict:
        """List all available flowers, their prices, and current stock."""
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT name, price, stock FROM flowers ORDER BY name"
            ).fetchall()
        return {"success": True, "inventory": [dict(r) for r in rows]}

    def place_flower_order(
        self, customer_name: str, item_name: str, quantity: int, delivery_date: str
    ) -> dict:
        """Place a flower shop order after confirming item, quantity, and delivery date."""
        if not customer_name.strip():
            return {"success": False, "error": "Customer name is required."}
        if quantity <= 0:
            return {"success": False, "error": "Quantity must be greater than zero."}
        err = _validate_date(delivery_date)
        if err:
            return {"success": False, "error": err}

        clean_name = customer_name.strip()
        clean_item = item_name.strip().lower()
        clean_date = delivery_date.strip()

        with self._connect() as conn:
            flower = conn.execute(
                "SELECT price, stock FROM flowers WHERE name = ?",
                (clean_item,),
            ).fetchone()
            if not flower:
                return {"success": False, "error": f"'{item_name}' not found in catalog."}
            if flower["stock"] < quantity:
                return {
                    "success": False,
                    "error": f"Only {flower['stock']} '{clean_item}' left in stock.",
                }

            conn.execute(
                "UPDATE flowers SET stock = stock - ? WHERE name = ?",
                (quantity, clean_item),
            )
            total_price = round(flower["price"] * quantity, 2)
            now = datetime.now().isoformat(timespec="seconds")
            insert_cur = conn.execute(
                """
                INSERT INTO flower_orders
                    (customer_name, item_name, quantity, delivery_date, total_price, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (clean_name, clean_item, quantity, clean_date, total_price, now),
            )
            order_id = insert_cur.lastrowid

        return {
            "success": True,
            "order": {
                "order_id": order_id,
                "customer_name": clean_name,
                "item_name": clean_item,
                "quantity": quantity,
                "delivery_date": clean_date,
                "total_price": total_price,
                "status": "confirmed",
            },
        }

    def list_flower_orders(self, customer_name: str = "") -> dict:
        """List confirmed flower orders, optionally filtered by customer name."""
        with self._connect() as conn:
            if customer_name.strip():
                rows = conn.execute(
                    """
                    SELECT id, customer_name, item_name, quantity, delivery_date, total_price, status
                    FROM flower_orders
                    WHERE LOWER(customer_name) = LOWER(?) AND status = 'confirmed'
                    ORDER BY id
                    """,
                    (customer_name.strip(),),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT id, customer_name, item_name, quantity, delivery_date, total_price, status
                    FROM flower_orders
                    WHERE status = 'confirmed'
                    ORDER BY id
                    """
                ).fetchall()
        return {"success": True, "orders": [dict(r) for r in rows]}

    def cancel_flower_order(self, order_id: int) -> dict:
        """Cancel a confirmed flower order by ID and restore stock."""
        with self._connect() as conn:
            row = conn.execute(
                "SELECT item_name, quantity, status FROM flower_orders WHERE id = ?",
                (order_id,),
            ).fetchone()
            if not row:
                return {"success": False, "error": f"Order #{order_id} not found."}
            if row["status"] != "confirmed":
                return {
                    "success": False,
                    "error": f"Order #{order_id} is already {row['status']}.",
                }

            conn.execute(
                "UPDATE flower_orders SET status = 'cancelled' WHERE id = ?",
                (order_id,),
            )
            conn.execute(
                "UPDATE flowers SET stock = stock + ? WHERE name = ?",
                (row["quantity"], row["item_name"]),
            )
        return {"success": True, "cancelled_id": order_id}
