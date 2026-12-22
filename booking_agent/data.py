"""Mock back-end systems (the "real data" an LLM can't reach on its own).

In production these would be the clinic's practice-management API and the
florist's order/inventory system. Here they are in-memory stores so the agent
can be run and tested without any external service.
"""

from __future__ import annotations

import itertools
from dataclasses import dataclass, field
from datetime import date, time, timedelta

# ---------------------------------------------------------------- clinic ----

DOCTORS = [
    {"doctor_id": "D1", "name": "Dr. Asha Rao", "specialty": "General Physician"},
    {"doctor_id": "D2", "name": "Dr. Vikram Shah", "specialty": "Dentist"},
    {"doctor_id": "D3", "name": "Dr. Neha Kulkarni", "specialty": "Dermatologist"},
    {"doctor_id": "D4", "name": "Dr. Rahul Menon", "specialty": "Pediatrician"},
]

# 30-minute slots, 10:00-13:00 and 15:00-18:00, Monday-Saturday.
CLINIC_SESSIONS = [(time(10, 0), time(13, 0)), (time(15, 0), time(18, 0))]
SLOT_MINUTES = 30


def clinic_slots_for(day: date) -> list[str]:
    if day.weekday() == 6:  # Sunday closed
        return []
    slots = []
    for start, end in CLINIC_SESSIONS:
        minutes = start.hour * 60 + start.minute
        end_minutes = end.hour * 60 + end.minute
        while minutes < end_minutes:
            slots.append(f"{minutes // 60:02d}:{minutes % 60:02d}")
            minutes += SLOT_MINUTES
    return slots


# --------------------------------------------------------------- florist ----

PRODUCTS = [
    {"product_id": "P1", "name": "Red Rose Bouquet (12 stems)", "category": "bouquet", "price_inr": 899, "stock": 20},
    {"product_id": "P2", "name": "Mixed Seasonal Bouquet", "category": "bouquet", "price_inr": 1199, "stock": 15},
    {"product_id": "P3", "name": "White Lily Arrangement", "category": "arrangement", "price_inr": 1499, "stock": 8},
    {"product_id": "P4", "name": "Orchid in Ceramic Pot", "category": "plant", "price_inr": 1899, "stock": 5},
    {"product_id": "P5", "name": "Sympathy Wreath", "category": "wreath", "price_inr": 2499, "stock": 3},
]

DELIVERY_SLOTS = ["09:00-12:00", "12:00-15:00", "15:00-18:00", "18:00-21:00"]
DELIVERY_SLOT_CAPACITY = 3  # orders per slot per day


# ----------------------------------------------------------------- store ----


@dataclass
class Store:
    """Holds bookings and orders. One instance per agent session."""

    today: date = field(default_factory=date.today)
    appointments: dict[str, dict] = field(default_factory=dict)
    orders: dict[str, dict] = field(default_factory=dict)
    stock: dict[str, int] = field(default_factory=lambda: {p["product_id"]: p["stock"] for p in PRODUCTS})
    _ids: itertools.count = field(default_factory=lambda: itertools.count(1001))

    def next_id(self, prefix: str) -> str:
        return f"{prefix}-{next(self._ids)}"

    @property
    def max_booking_date(self) -> date:
        return self.today + timedelta(days=30)
