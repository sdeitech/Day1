"""SQLite setup + seed data for the Clinic and Florist businesses."""
import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).parent / "bookings.db"


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


SCHEMA = """
CREATE TABLE IF NOT EXISTS doctors (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    specialty TEXT NOT NULL,
    working_days TEXT NOT NULL          -- e.g. 'Mon,Tue,Wed'
);
CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    doctor_id INTEGER NOT NULL REFERENCES doctors(id),
    date TEXT NOT NULL,                 -- YYYY-MM-DD
    time TEXT NOT NULL,                 -- HH:MM
    reason TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (doctor_id, date, time)
);
CREATE TABLE IF NOT EXISTS flowers (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    price_per_stem REAL NOT NULL,
    stock INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    items_json TEXT NOT NULL,
    total REAL NOT NULL,
    delivery_date TEXT NOT NULL,
    delivery_slot TEXT NOT NULL,
    address TEXT NOT NULL,
    note TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
"""

DOCTORS = [
    (1, "Dr. Asha Rao", "General Physician", "Mon,Tue,Wed,Thu,Fri"),
    (2, "Dr. Vikram Mehta", "Dentist", "Mon,Wed,Fri,Sat"),
    (3, "Dr. Neha Kapoor", "Dermatologist", "Tue,Thu,Sat"),
    (4, "Dr. Arjun Iyer", "Pediatrician", "Mon,Tue,Thu,Fri"),
]

FLOWERS = [
    (1, "Rose", "Red", 40.0, 200),
    (2, "Rose", "White", 45.0, 120),
    (3, "Tulip", "Yellow", 60.0, 80),
    (4, "Lily", "White", 80.0, 50),
    (5, "Orchid", "Purple", 150.0, 30),
    (6, "Sunflower", "Yellow", 50.0, 60),
    (7, "Carnation", "Pink", 25.0, 150),
]

CLINIC_SLOTS = ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30",
                "14:00", "14:30", "15:00", "15:30", "16:00", "16:30"]
DELIVERY_SLOTS = ["09:00-12:00", "12:00-15:00", "15:00-18:00", "18:00-21:00"]
MAX_ORDERS_PER_DELIVERY_SLOT = 3

# Business facts the agent may answer questions from (demo data: edit to match the real businesses).
# The LLM is told to answer ONLY from these facts, the doctor list and the flower catalog.
BUSINESS_INFO = {
    "clinic": {
        "name": "CityCare Clinic",
        "address": "2nd Floor, Lotus Plaza, 14 MG Road, Indore 452001 (opposite Central Mall)",
        "phone": "+91 731 400 1234",
        "hours": "Mon-Sat, 09:00-12:00 and 14:00-17:00. Closed Sundays. Each doctor works only on their listed days.",
        "consultation_fee": "Rs 500 (General Physician, Pediatrician), Rs 700 (Dentist, Dermatologist)",
        "appointment_length": "30 minutes",
        "payment": "Cash, UPI and cards",
        "parking": "Free basement parking at Lotus Plaza",
        "walk_ins": "Walk-ins are seen only if a slot is free; booking is recommended",
        "cancellation": "Free cancellation up to 2 hours before the appointment by calling the clinic",
        "emergency": "No emergency care. In an emergency call 112 (ambulance 108)",
    },
    "florist": {
        "name": "Petal & Stem Florist",
        "address": "Shop 3, Green Arcade, 22 Race Course Road, Indore 452003",
        "phone": "+91 731 400 5678",
        "hours": "Shop open daily 08:00-21:00",
        "delivery_area": "Anywhere within Indore city limits",
        "delivery_fee": "Free above Rs 1000, otherwise Rs 99",
        "delivery_windows": "09:00-12:00, 12:00-15:00, 15:00-18:00, 18:00-21:00 (max 3 orders per window)",
        "same_day": "Same-day delivery if ordered at least 3 hours before the window starts",
        "card_message": "A free handwritten card message with every order",
        "payment": "Cash on delivery, UPI and cards",
        "freshness": "Flowers are sourced fresh every morning",
    },
}


def init_db(reset: bool = False) -> None:
    if reset and DB_PATH.exists():
        DB_PATH.unlink()
    with get_conn() as conn:
        conn.executescript(SCHEMA)
        # Columns added later (real nearby places); ALTER is skipped if they already exist.
        for table, col in [("doctors", "source TEXT DEFAULT 'demo'"), ("doctors", "slots TEXT"),
                           ("doctors", "address TEXT"), ("doctors", "phone TEXT"), ("orders", "shop TEXT")]:
            try:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {col}")
            except sqlite3.OperationalError:
                pass
        conn.executemany("INSERT OR IGNORE INTO doctors (id, name, specialty, working_days) VALUES (?,?,?,?)",
                         DOCTORS)
        conn.executemany("INSERT OR IGNORE INTO flowers VALUES (?,?,?,?,?)", FLOWERS)


if __name__ == "__main__":
    init_db(reset=True)
    print(f"Database created at {DB_PATH}")
