import os
import sqlite3
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

load_dotenv()

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "concierge.db"


def get_db_path(custom_path: Optional[Path] = None) -> Path:
    if custom_path is not None:
        custom_path.parent.mkdir(parents=True, exist_ok=True)
        return custom_path
    env_path = os.getenv("DB_PATH", "").strip()
    path = Path(env_path) if env_path else DEFAULT_DB_PATH
    if not path.is_absolute():
        path = Path(__file__).resolve().parent.parent / path
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def get_connection(db_path: Optional[Path] = None) -> sqlite3.Connection:
    conn = sqlite3.connect(get_db_path(db_path))
    conn.row_factory = sqlite3.Row
    return conn


def init_db(db_path: Optional[Path] = None) -> None:
    with get_connection(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS services (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                provider TEXT NOT NULL,
                duration_min INTEGER NOT NULL,
                price REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS catalog (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                category TEXT NOT NULL,
                price REAL NOT NULL,
                in_stock INTEGER NOT NULL DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS appointments (
                ref_id TEXT PRIMARY KEY,
                customer_name TEXT NOT NULL,
                phone TEXT NOT NULL,
                service TEXT NOT NULL,
                provider TEXT NOT NULL,
                appt_date TEXT NOT NULL,
                time_slot TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'confirmed',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS orders (
                ref_id TEXT PRIMARY KEY,
                customer_name TEXT NOT NULL,
                phone TEXT NOT NULL,
                item_name TEXT NOT NULL,
                quantity INTEGER NOT NULL,
                delivery_address TEXT NOT NULL,
                delivery_date TEXT NOT NULL,
                total_price REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'confirmed',
                created_at TEXT NOT NULL
            );
            """
        )

        # Seed default wellness services
        services = [
            ("General Consultation", "Dr. Meera Rao", 20, 40.0),
            ("Dental Checkup", "Dr. Arjun Verma", 30, 50.0),
            ("Physiotherapy Session", "Dr. Meera Rao", 45, 65.0),
        ]
        conn.executemany(
            "INSERT OR IGNORE INTO services (name, provider, duration_min, price) VALUES (?, ?, ?, ?)",
            services,
        )

        # Seed default florist catalog
        catalog = [
            ("Classic Red Roses", "Bouquet", 35.0, 1),
            ("Orchid Bouquet", "Bouquet", 55.0, 1),
            ("Sunflower Basket", "Arrangement", 40.0, 1),
            ("Lavender Arrangement", "Arrangement", 45.0, 1),
        ]
        conn.executemany(
            "INSERT OR IGNORE INTO catalog (name, category, price, in_stock) VALUES (?, ?, ?, ?)",
            catalog,
        )
        conn.commit()

