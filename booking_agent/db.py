"""SQLite data layer: the "real data" the agent reaches through its tools.

The database is created and seeded on first use at data/booking.db.
Delete that file to reset everything.
"""
import os
import sqlite3
from pathlib import Path

DB_PATH = Path(os.getenv("BOOKING_DB", Path(__file__).resolve().parent.parent / "data" / "booking.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS doctors (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    specialty TEXT NOT NULL,
    work_days TEXT NOT NULL,          -- e.g. "Mon,Tue,Wed,Thu,Fri"
    start_hour INTEGER NOT NULL,      -- 24h clock
    end_hour INTEGER NOT NULL,
    fee INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doctor_id INTEGER NOT NULL REFERENCES doctors(id),
    patient_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    date TEXT NOT NULL,               -- YYYY-MM-DD
    time TEXT NOT NULL,               -- HH:MM
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'BOOKED',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    price INTEGER NOT NULL,
    stock INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity INTEGER NOT NULL,
    delivery_date TEXT NOT NULL,
    delivery_slot TEXT NOT NULL,
    address TEXT NOT NULL,
    card_message TEXT,
    total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'CONFIRMED',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
"""

DOCTORS = [
    (1, "Dr. Anita Sharma", "General Physician", "Mon,Tue,Wed,Thu,Fri,Sat", 9, 13, 500),
    (2, "Dr. Rakesh Verma", "Dentist", "Mon,Wed,Fri", 10, 17, 800),
    (3, "Dr. Meera Iyer", "Dermatologist", "Tue,Thu,Sat", 11, 16, 900),
    (4, "Dr. Sanjay Gupta", "Pediatrician", "Mon,Tue,Wed,Thu,Fri", 14, 19, 700),
]

PRODUCTS = [
    (1, "Red Rose Bouquet (12 stems)", "Bouquet", 899, 20),
    (2, "Mixed Seasonal Bouquet", "Bouquet", 1199, 15),
    (3, "White Lily Arrangement", "Arrangement", 1499, 8),
    (4, "Orchid Pot", "Plant", 1899, 5),
    (5, "Sunflower Basket", "Basket", 999, 0),   # out of stock on purpose
    (6, "Birthday Flowers + Cake Combo", "Combo", 2299, 10),
]


def get_conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    if conn.execute("SELECT COUNT(*) FROM doctors").fetchone()[0] == 0:
        conn.executemany("INSERT INTO doctors VALUES (?,?,?,?,?,?,?)", DOCTORS)
        conn.executemany("INSERT INTO products VALUES (?,?,?,?,?)", PRODUCTS)
        conn.commit()
    return conn
