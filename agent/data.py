"""In-memory mock data store for the clinic and the shop.

Replace these dicts with real DB / API calls in production.
"""
from datetime import date, timedelta

# ---------------------------------------------------------------- Clinic ----
DOCTORS = {
    "D1": {"id": "D1", "name": "Dr. Anita Sharma", "specialty": "General Physician", "fee": 500},
    "D2": {"id": "D2", "name": "Dr. Rahul Mehta", "specialty": "Dentist", "fee": 800},
    "D3": {"id": "D3", "name": "Dr. Priya Nair", "specialty": "Dermatologist", "fee": 1000},
    "D4": {"id": "D4", "name": "Dr. Sanjay Verma", "specialty": "Pediatrician", "fee": 700},
}

SLOT_TIMES = ["10:00", "11:00", "12:00", "14:00", "15:00", "16:00"]
CLINIC_DAYS_AHEAD = 14  # bookings allowed up to N days ahead, Mon–Sat

APPOINTMENTS: dict[str, dict] = {}  # appointment_id -> appointment


def clinic_open_on(d: date) -> bool:
    today = date.today()
    return today <= d <= today + timedelta(days=CLINIC_DAYS_AHEAD) and d.weekday() != 6  # closed Sunday


def booked_slots(doctor_id: str, d: date) -> set[str]:
    return {
        a["time"]
        for a in APPOINTMENTS.values()
        if a["doctor_id"] == doctor_id and a["date"] == d.isoformat() and a["status"] == "BOOKED"
    }


# ------------------------------------------------------------------ Shop ----
PRODUCTS = {
    "P100": {"sku": "P100", "name": "Wireless Mouse", "category": "electronics", "price": 799, "stock": 25},
    "P101": {"sku": "P101", "name": "Mechanical Keyboard", "category": "electronics", "price": 3499, "stock": 10},
    "P102": {"sku": "P102", "name": "USB-C Charger 65W", "category": "electronics", "price": 1899, "stock": 15},
    "P200": {"sku": "P200", "name": "Cotton T-Shirt", "category": "clothing", "price": 499, "stock": 50},
    "P201": {"sku": "P201", "name": "Denim Jeans", "category": "clothing", "price": 1599, "stock": 20},
    "P300": {"sku": "P300", "name": "Green Tea (100 bags)", "category": "grocery", "price": 349, "stock": 40},
    "P301": {"sku": "P301", "name": "Almonds 500g", "category": "grocery", "price": 599, "stock": 30},
}

FREE_DELIVERY_ABOVE = 999
DELIVERY_FEE = 49

ORDERS: dict[str, dict] = {}  # order_id -> order
