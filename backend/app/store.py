"""SQLite persistence layer for City Health Clinic and Bloom Flower Shop."""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Iterator

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "booking.db"

DOCTORS_SEED = [
    ("doc_patel", "Dr. Maya Patel", "Pediatrician", "Suite 204, West Wing", 90),
    ("doc_brooks", "Dr. Liam Brooks", "Pediatrician", "Suite 206, West Wing", 95),
    ("doc_rostova", "Dr. Elena Rostova", "General Physician", "Suite 102, Main Floor", 80),
    ("doc_chen", "Dr. Marcus Chen", "Cardiologist", "Suite 310, Heart Center", 140),
    ("doc_alvarez", "Dr. Sofia Alvarez", "Dermatologist", "Suite 215, East Wing", 110),
    ("doc_kim", "Dr. Noah Kim", "Dentist", "Suite 118, Dental Care", 100),
]

DEFAULT_TIME_SLOTS = [
    "09:00 AM",
    "10:30 AM",
    "12:00 PM",
    "02:30 PM",
    "04:00 PM",
]

FLOWERS_SEED = [
    (
        "flw_rose",
        "Red Rose Bouquet",
        "12 fresh long-stem crimson roses arranged with baby's breath and eucalyptus.",
        45.00,
        15,
        "Romantic, Anniversary, Love",
    ),
    (
        "flw_sunflower",
        "Sunny Sunflower Bunch",
        "8 bright golden sunflowers wrapped in rustic kraft paper with seasonal greens.",
        32.00,
        12,
        "Cheerful, Congratulations, Thank You",
    ),
    (
        "flw_tulip",
        "Pastel Tulip Arrangement",
        "10 soft pink, yellow, and lavender tulips arranged in a clear glass vase.",
        38.00,
        10,
        "Birthday, Thank You, Spring",
    ),
    (
        "flw_lily",
        "White Lily Elegance",
        "6 fragrant white oriental lilies with lush green foliage in a ceramic vase.",
        42.00,
        8,
        "Sympathy, Get Well, Peace",
    ),
    (
        "flw_orchid",
        "Lavender Orchid Pot",
        "Double-stem blooming phalaenopsis orchid in a modern stoneware planter.",
        55.00,
        6,
        "Housewarming, Gift, Congratulations",
    ),
    (
        "flw_meadow",
        "Wildflower Meadow Mix",
        "Colorful hand-tied bouquet of daisies, snapdragons, and seasonal wildflowers.",
        36.00,
        14,
        "Everyday, Just Because, Birthday",
    ),
]


class BookingStore:
    """Thread-safe SQLite store for clinic appointments and flower orders."""

    def __init__(self, db_path: str | Path | None = None) -> None:
        env_path = os.getenv("BOOKING_DB_PATH")
        self.db_path = Path(db_path or env_path or DEFAULT_DB_PATH)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, timeout=15.0)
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
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS doctors (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    specialty TEXT NOT NULL,
                    location TEXT NOT NULL,
                    fee_usd INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS clinic_slots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    doctor_id TEXT NOT NULL,
                    slot_date TEXT NOT NULL,
                    time_slot TEXT NOT NULL,
                    is_booked INTEGER NOT NULL DEFAULT 0,
                    UNIQUE(doctor_id, slot_date, time_slot),
                    FOREIGN KEY(doctor_id) REFERENCES doctors(id)
                );

                CREATE TABLE IF NOT EXISTS appointments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    reference_code TEXT UNIQUE NOT NULL,
                    session_id TEXT NOT NULL,
                    doctor_id TEXT NOT NULL,
                    doctor_name TEXT NOT NULL,
                    specialty TEXT NOT NULL,
                    location TEXT NOT NULL,
                    slot_date TEXT NOT NULL,
                    time_slot TEXT NOT NULL,
                    patient_name TEXT NOT NULL,
                    patient_phone TEXT NOT NULL,
                    reason TEXT NOT NULL DEFAULT '',
                    fee_usd INTEGER NOT NULL,
                    status TEXT NOT NULL DEFAULT 'Confirmed',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS flower_items (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL,
                    price_usd REAL NOT NULL,
                    stock INTEGER NOT NULL,
                    occasions TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS flower_orders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    reference_code TEXT UNIQUE NOT NULL,
                    session_id TEXT NOT NULL,
                    item_id TEXT NOT NULL,
                    item_name TEXT NOT NULL,
                    quantity INTEGER NOT NULL,
                    unit_price REAL NOT NULL,
                    total_price REAL NOT NULL,
                    recipient_name TEXT NOT NULL,
                    delivery_address TEXT NOT NULL,
                    delivery_date TEXT NOT NULL,
                    delivery_window TEXT NOT NULL,
                    card_message TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'Confirmed',
                    created_at TEXT NOT NULL
                );
                """
            )

            for doc in DOCTORS_SEED:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO doctors (id, name, specialty, location, fee_usd)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    doc,
                )

            today = date.today()
            for day_offset in range(7):
                day_str = (today + timedelta(days=day_offset)).isoformat()
                for doc_id, *_ in DOCTORS_SEED:
                    for idx, slot_time in enumerate(DEFAULT_TIME_SLOTS):
                        # Leave realistic variety while ensuring ample availability
                        if day_offset == 0 and doc_id == "doc_chen" and idx == 0:
                            is_booked = 1
                        else:
                            is_booked = 0
                        conn.execute(
                            """
                            INSERT OR IGNORE INTO clinic_slots (doctor_id, slot_date, time_slot, is_booked)
                            VALUES (?, ?, ?, ?)
                            """,
                            (doc_id, day_str, slot_time, is_booked),
                        )

            for flower in FLOWERS_SEED:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO flower_items (id, name, description, price_usd, stock, occasions)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    flower,
                )

    def search_doctors(
        self,
        specialty: str = "",
        doctor_name: str = "",
        slot_date: str = "",
    ) -> list[dict[str, Any]]:
        today_str = date.today().isoformat()
        with self._connect() as conn:
            query = "SELECT id, name, specialty, location, fee_usd FROM doctors WHERE 1=1"
            params: list[Any] = []
            if specialty.strip():
                query += " AND LOWER(specialty) LIKE ?"
                params.append(f"%{specialty.strip().lower()}%")
            if doctor_name.strip():
                query += " AND LOWER(name) LIKE ?"
                params.append(f"%{doctor_name.strip().lower()}%")
            query += " ORDER BY specialty, name"
            docs = conn.execute(query, params).fetchall()

            results: list[dict[str, Any]] = []
            for doc in docs:
                slot_query = """
                    SELECT slot_date, time_slot
                    FROM clinic_slots
                    WHERE doctor_id = ? AND is_booked = 0 AND slot_date >= ?
                """
                slot_params: list[Any] = [doc["id"], today_str]
                if slot_date.strip():
                    slot_query += " AND slot_date = ?"
                    slot_params.append(slot_date.strip())
                slot_query += " ORDER BY slot_date, id"
                slots_rows = conn.execute(slot_query, slot_params).fetchall()

                grouped: dict[str, list[str]] = {}
                for row in slots_rows:
                    grouped.setdefault(row["slot_date"], []).append(row["time_slot"])

                results.append(
                    {
                        "doctor_id": doc["id"],
                        "name": doc["name"],
                        "specialty": doc["specialty"],
                        "location": doc["location"],
                        "fee_usd": doc["fee_usd"],
                        "available_slots_by_date": grouped,
                    }
                )
            return results

    def book_appointment(
        self,
        session_id: str,
        doctor_id: str,
        slot_date: str,
        time_slot: str,
        patient_name: str,
        patient_phone: str,
        reason: str = "",
    ) -> dict[str, Any]:
        with self._connect() as conn:
            doc = conn.execute(
                "SELECT id, name, specialty, location, fee_usd FROM doctors WHERE id = ?",
                (doctor_id,),
            ).fetchone()
            if not doc:
                raise ValueError("Selected doctor was not found.")

            # Normalize time slot lookup case-insensitively
            slot = conn.execute(
                """
                SELECT id, time_slot, is_booked
                FROM clinic_slots
                WHERE doctor_id = ? AND slot_date = ? AND LOWER(time_slot) = LOWER(?)
                """,
                (doctor_id, slot_date, time_slot.strip()),
            ).fetchone()
            if not slot:
                raise ValueError("That appointment slot is not offered on the selected date.")
            if slot["is_booked"]:
                raise ValueError("That appointment slot has just been booked. Please choose another time.")

            updated = conn.execute(
                "UPDATE clinic_slots SET is_booked = 1 WHERE id = ? AND is_booked = 0",
                (slot["id"],),
            )
            if updated.rowcount != 1:
                raise ValueError("That appointment slot is no longer available.")

            next_num = (
                conn.execute("SELECT COALESCE(MAX(id), 0) + 1001 FROM appointments").fetchone()[0]
            )
            ref_code = f"CHC-{next_num}"
            created_at = datetime.now().isoformat(timespec="seconds")

            conn.execute(
                """
                INSERT INTO appointments (
                    reference_code, session_id, doctor_id, doctor_name, specialty,
                    location, slot_date, time_slot, patient_name, patient_phone,
                    reason, fee_usd, status, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Confirmed', ?)
                """,
                (
                    ref_code,
                    session_id,
                    doc["id"],
                    doc["name"],
                    doc["specialty"],
                    doc["location"],
                    slot_date,
                    slot["time_slot"],
                    patient_name.strip(),
                    patient_phone.strip(),
                    reason.strip() or "General consultation",
                    doc["fee_usd"],
                    created_at,
                ),
            )

            return {
                "type": "clinic",
                "reference_code": ref_code,
                "status": "Confirmed",
                "title": "Clinic Appointment Confirmed",
                "provider": "City Health Clinic",
                "doctor_name": doc["name"],
                "specialty": doc["specialty"],
                "location": doc["location"],
                "date": slot_date,
                "time": slot["time_slot"],
                "patient_name": patient_name.strip(),
                "patient_phone": patient_phone.strip(),
                "reason": reason.strip() or "General consultation",
                "fee": f"${doc['fee_usd']}",
            }

    def search_flowers(self, query: str = "", occasion: str = "") -> list[dict[str, Any]]:
        with self._connect() as conn:
            sql = "SELECT id, name, description, price_usd, stock, occasions FROM flower_items WHERE 1=1"
            params: list[Any] = []
            if query.strip():
                q = f"%{query.strip().lower()}%"
                sql += " AND (LOWER(name) LIKE ? OR LOWER(description) LIKE ?)"
                params.extend([q, q])
            if occasion.strip():
                sql += " AND LOWER(occasions) LIKE ?"
                params.append(f"%{occasion.strip().lower()}%")
            sql += " ORDER BY name"
            rows = conn.execute(sql, params).fetchall()
            return [
                {
                    "item_id": row["id"],
                    "name": row["name"],
                    "description": row["description"],
                    "price_usd": row["price_usd"],
                    "stock": row["stock"],
                    "occasions": row["occasions"],
                }
                for row in rows
            ]

    def place_flower_order(
        self,
        session_id: str,
        item_id: str,
        quantity: int,
        recipient_name: str,
        delivery_address: str,
        delivery_date: str,
        delivery_window: str = "Afternoon (1 PM - 5 PM)",
        card_message: str = "",
    ) -> dict[str, Any]:
        with self._connect() as conn:
            item = conn.execute(
                "SELECT id, name, price_usd, stock FROM flower_items WHERE id = ?",
                (item_id,),
            ).fetchone()
            if not item:
                raise ValueError("Selected flower arrangement was not found.")
            if quantity <= 0:
                raise ValueError("Quantity must be at least 1.")
            if item["stock"] < quantity:
                raise ValueError(
                    f"Only {item['stock']} of {item['name']} currently available in stock."
                )

            updated = conn.execute(
                "UPDATE flower_items SET stock = stock - ? WHERE id = ? AND stock >= ?",
                (quantity, item_id, quantity),
            )
            if updated.rowcount != 1:
                raise ValueError("Insufficient flower stock available.")

            unit_price = float(item["price_usd"])
            total_price = round(unit_price * quantity, 2)
            next_num = (
                conn.execute("SELECT COALESCE(MAX(id), 0) + 2001 FROM flower_orders").fetchone()[0]
            )
            ref_code = f"BFS-{next_num}"
            created_at = datetime.now().isoformat(timespec="seconds")

            conn.execute(
                """
                INSERT INTO flower_orders (
                    reference_code, session_id, item_id, item_name, quantity,
                    unit_price, total_price, recipient_name, delivery_address,
                    delivery_date, delivery_window, card_message, status, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Confirmed', ?)
                """,
                (
                    ref_code,
                    session_id,
                    item["id"],
                    item["name"],
                    quantity,
                    unit_price,
                    total_price,
                    recipient_name.strip(),
                    delivery_address.strip(),
                    delivery_date,
                    delivery_window.strip() or "Afternoon (1 PM - 5 PM)",
                    card_message.strip(),
                    created_at,
                ),
            )

            return {
                "type": "flowers",
                "reference_code": ref_code,
                "status": "Confirmed",
                "title": "Flower Order Confirmed",
                "provider": "Bloom Flower Shop",
                "item_name": item["name"],
                "quantity": quantity,
                "total_price": f"${total_price:.2f}",
                "recipient_name": recipient_name.strip(),
                "delivery_address": delivery_address.strip(),
                "delivery_date": delivery_date,
                "delivery_window": delivery_window.strip() or "Afternoon (1 PM - 5 PM)",
                "card_message": card_message.strip(),
            }

    def get_session_bookings(self, session_id: str) -> dict[str, list[dict[str, Any]]]:
        with self._connect() as conn:
            appts = conn.execute(
                """
                SELECT reference_code, doctor_name, specialty, location, slot_date,
                       time_slot, patient_name, patient_phone, reason, fee_usd, status
                FROM appointments
                WHERE session_id = ?
                ORDER BY id DESC
                """,
                (session_id,),
            ).fetchall()

            orders = conn.execute(
                """
                SELECT reference_code, item_name, quantity, total_price, recipient_name,
                       delivery_address, delivery_date, delivery_window, card_message, status
                FROM flower_orders
                WHERE session_id = ?
                ORDER BY id DESC
                """,
                (session_id,),
            ).fetchall()

            return {
                "appointments": [
                    {
                        "type": "clinic",
                        "reference_code": r["reference_code"],
                        "status": r["status"],
                        "title": "Clinic Appointment Confirmed",
                        "provider": "City Health Clinic",
                        "doctor_name": r["doctor_name"],
                        "specialty": r["specialty"],
                        "location": r["location"],
                        "date": r["slot_date"],
                        "time": r["time_slot"],
                        "patient_name": r["patient_name"],
                        "patient_phone": r["patient_phone"],
                        "reason": r["reason"],
                        "fee": f"${r['fee_usd']}",
                    }
                    for r in appts
                ],
                "flower_orders": [
                    {
                        "type": "flowers",
                        "reference_code": r["reference_code"],
                        "status": r["status"],
                        "title": "Flower Order Confirmed",
                        "provider": "Bloom Flower Shop",
                        "item_name": r["item_name"],
                        "quantity": r["quantity"],
                        "total_price": f"${r['total_price']:.2f}",
                        "recipient_name": r["recipient_name"],
                        "delivery_address": r["delivery_address"],
                        "delivery_date": r["delivery_date"],
                        "delivery_window": r["delivery_window"],
                        "card_message": r["card_message"],
                    }
                    for r in orders
                ],
            }
