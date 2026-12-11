"""SQLite storage: schema creation and seed data for both businesses."""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS providers (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    name           TEXT NOT NULL UNIQUE,
    specialty      TEXT NOT NULL,
    available_days TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS appointments (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_ref      TEXT NOT NULL UNIQUE,
    patient_name     TEXT NOT NULL,
    patient_phone    TEXT,
    doctor_name      TEXT NOT NULL,
    specialty        TEXT,
    appointment_date TEXT NOT NULL,
    appointment_time TEXT NOT NULL,
    reason           TEXT,
    status           TEXT NOT NULL DEFAULT 'confirmed',
    created_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_items (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE,
    category    TEXT NOT NULL,
    price       REAL NOT NULL,
    description TEXT,
    in_stock    INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS orders (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    order_ref        TEXT NOT NULL UNIQUE,
    customer_name    TEXT NOT NULL,
    customer_phone   TEXT,
    delivery_address TEXT NOT NULL,
    delivery_date    TEXT NOT NULL,
    item_name        TEXT NOT NULL,
    quantity         INTEGER NOT NULL,
    total_price      REAL NOT NULL,
    gift_message     TEXT,
    status           TEXT NOT NULL DEFAULT 'confirmed',
    created_at       TEXT NOT NULL
);
"""

SEED_PROVIDERS = [
    ("Dr. Maya Patel", "General Practice", "Mon, Tue, Wed, Thu, Fri"),
    ("Dr. Liam Chen", "Dermatology", "Mon, Wed, Fri"),
    ("Dr. Sofia Alvarez", "Physiotherapy", "Tue, Thu, Sat"),
    ("Dr. Noah Okafor", "Nutrition & Dietetics", "Mon, Tue, Thu"),
]

SEED_CATALOG = [
    ("Classic Red Roses", "Roses", 49.99, "A dozen long-stem red roses, hand-tied with eucalyptus.", 1),
    ("Sunflower Sunshine Bundle", "Seasonal", 34.50, "Ten bright sunflowers wrapped in kraft paper.", 1),
    ("Spring Tulip Medley", "Tulips", 29.99, "Mixed pastel tulips arranged in a clear glass vase.", 1),
    ("White Lily Elegance", "Lilies", 42.00, "Fragrant white oriental lilies with seasonal greenery.", 1),
    ("Phalaenopsis Orchid Pot", "Plants", 59.00, "A white orchid in a hand-glazed ceramic pot.", 0),
]


class Database:
    """Opens a fresh connection per unit of work, which keeps SQLite thread-safe under FastAPI."""

    def __init__(self, path: str | Path):
        self.path = str(path)
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def init(self) -> None:
        with self.connect() as conn:
            conn.executescript(SCHEMA)
            conn.executemany(
                "INSERT OR IGNORE INTO providers (name, specialty, available_days) VALUES (?, ?, ?)",
                SEED_PROVIDERS,
            )
            conn.executemany(
                "INSERT OR IGNORE INTO catalog_items (name, category, price, description, in_stock) "
                "VALUES (?, ?, ?, ?, ?)",
                SEED_CATALOG,
            )
