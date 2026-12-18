"""SQLite data layer: the "real data" the agent's tools read and write.

Creates and seeds bookings.db on first run (clinic doctors + slots, florist products).
"""
import sqlite3
from datetime import date, timedelta
from pathlib import Path

DB_PATH = Path(__file__).with_name("bookings.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS doctors (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    specialty TEXT NOT NULL,
    fee INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS slots (
    id INTEGER PRIMARY KEY,
    doctor_id INTEGER NOT NULL REFERENCES doctors(id),
    slot_date TEXT NOT NULL,
    slot_time TEXT NOT NULL,
    is_booked INTEGER NOT NULL DEFAULT 0,
    UNIQUE (doctor_id, slot_date, slot_time)
);
CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY,
    slot_id INTEGER NOT NULL REFERENCES slots(id),
    patient_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'confirmed'
);
CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    price INTEGER NOT NULL,
    stock INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    delivery_date TEXT NOT NULL,
    address TEXT NOT NULL,
    card_message TEXT,
    total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'confirmed'
);
CREATE TABLE IF NOT EXISTS order_items (
    order_id INTEGER NOT NULL REFERENCES orders(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity INTEGER NOT NULL,
    unit_price INTEGER NOT NULL
);
"""

DOCTORS = [
    ("Dr. Anjali Mehta", "General Physician", 500),
    ("Dr. Rohan Kapoor", "Dentist", 700),
    ("Dr. Sneha Iyer", "Dermatologist", 800),
    ("Dr. Vikram Singh", "Pediatrician", 600),
]

PRODUCTS = [
    ("Red Rose Bouquet (12 stems)", "bouquet", 899, 15),
    ("Mixed Lily Bouquet", "bouquet", 1199, 8),
    ("Sunflower Basket", "basket", 999, 5),
    ("Orchid Pot", "plant", 1499, 4),
    ("Carnation Bunch (20 stems)", "bouquet", 649, 20),
    ("Wedding Table Centerpiece", "arrangement", 2499, 3),
]

SLOT_TIMES = ["10:00", "11:00", "12:00", "15:00", "16:00", "17:00"]


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    """Create tables, seed reference data, and make sure slots exist for the next 14 days."""
    with connect() as conn:
        conn.executescript(SCHEMA)
        if conn.execute("SELECT COUNT(*) FROM doctors").fetchone()[0] == 0:
            conn.executemany("INSERT INTO doctors (name, specialty, fee) VALUES (?, ?, ?)", DOCTORS)
        if conn.execute("SELECT COUNT(*) FROM products").fetchone()[0] == 0:
            conn.executemany(
                "INSERT INTO products (name, category, price, stock) VALUES (?, ?, ?, ?)", PRODUCTS
            )
        doctor_ids = [r[0] for r in conn.execute("SELECT id FROM doctors")]
        today = date.today()
        for offset in range(14):
            day = today + timedelta(days=offset)
            if day.weekday() == 6:  # clinic closed on Sundays
                continue
            for doc_id in doctor_ids:
                for t in SLOT_TIMES:
                    conn.execute(
                        "INSERT OR IGNORE INTO slots (doctor_id, slot_date, slot_time) VALUES (?, ?, ?)",
                        (doc_id, day.isoformat(), t),
                    )
