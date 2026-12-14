"""Seed the MOCK provider catalogues. Idempotent - safe to run on every boot."""
from __future__ import annotations

import logging
from decimal import Decimal

from sqlalchemy.orm import Session

from app.models import MockDoctorProvider, MockFlowerProvider

logger = logging.getLogger(__name__)

FLOWERS = [
    ("FLW-ROSE-RED", "rose", "Red Roses - Classic Bunch", "120.00", "Any", 500),
    ("FLW-ROSE-PINK", "rose", "Pink Roses - Pastel Bunch", "110.00", "Any", 400),
    ("FLW-ROSE-WHITE", "rose", "White Roses - Peace Bunch", "115.00", "Any", 350),
    ("FLW-TULIP-MIX", "tulip", "Mixed Tulips - Spring Mix", "180.00", "Any", 200),
    ("FLW-LILY-WHITE", "lily", "White Lilies - Elegance", "150.00", "Any", 250),
    ("FLW-ORCHID-PUR", "orchid", "Purple Orchids - Premium", "260.00", "Any", 120),
    ("FLW-SUNF-YEL", "sunflower", "Sunflowers - Bright Day", "90.00", "Any", 300),
    ("FLW-CARN-MIX", "carnation", "Mixed Carnations - Cheerful", "70.00", "Any", 450),
    ("FLW-GERB-MIX", "gerbera", "Mixed Gerberas - Daisy Joy", "80.00", "Any", 400),
]

DOCTORS = [
    ("DOC-CAR-001", "Dr. Asha Rao", "cardiologist", "Bengaluru", "TEST PROVIDER Heart Clinic", "900.00",
     ["09:00", "10:30", "12:00", "16:00", "17:30"]),
    ("DOC-CAR-002", "Dr. Vikram Nair", "cardiologist", "Bengaluru", "TEST PROVIDER CardioCare", "1100.00",
     ["09:30", "11:00", "15:00", "18:00"]),
    ("DOC-CAR-003", "Dr. Meera Iyer", "cardiologist", "Mumbai", "TEST PROVIDER Heart Centre", "1250.00",
     ["10:00", "11:30", "14:00", "16:30"]),
    ("DOC-DER-001", "Dr. Sana Khan", "dermatologist", "Bengaluru", "TEST PROVIDER Skin Studio", "700.00",
     ["09:00", "11:00", "13:00", "17:00"]),
    ("DOC-DER-002", "Dr. Rohan Das", "dermatologist", "Delhi", "TEST PROVIDER DermaPoint", "750.00",
     ["10:00", "12:30", "15:30", "18:30"]),
    ("DOC-GEN-001", "Dr. Priya Menon", "general physician", "Bengaluru", "TEST PROVIDER Family Clinic", "500.00",
     ["09:00", "10:00", "11:00", "16:00", "18:00"]),
    ("DOC-GEN-002", "Dr. Arjun Shetty", "general physician", "Mumbai", "TEST PROVIDER City Clinic", "550.00",
     ["09:30", "12:00", "17:00"]),
    ("DOC-DEN-001", "Dr. Nikhil Jain", "dentist", "Bengaluru", "TEST PROVIDER Dental Arc", "650.00",
     ["10:00", "12:00", "15:00", "17:30"]),
    ("DOC-ORT-001", "Dr. Kavya Reddy", "orthopedic", "Bengaluru", "TEST PROVIDER Bone & Joint", "850.00",
     ["09:00", "11:30", "14:30", "18:00"]),
    ("DOC-PED-001", "Dr. Imran Sheikh", "pediatrician", "Bengaluru", "TEST PROVIDER Kids Care", "600.00",
     ["09:00", "10:30", "16:00", "17:00"]),
    ("DOC-ENT-001", "Dr. Leena Fernandes", "ent", "Bengaluru", "TEST PROVIDER ENT Hub", "650.00",
     ["10:00", "11:00", "15:00"]),
]


def seed_catalogue(db: Session) -> dict[str, int]:
    """Insert catalogue rows that do not exist yet."""
    added_f = 0
    for sku, ftype, name, price, city, stock in FLOWERS:
        if db.query(MockFlowerProvider).filter(MockFlowerProvider.sku == sku).first():
            continue
        db.add(
            MockFlowerProvider(
                sku=sku, flower_type=ftype, display_name=name,
                unit_price=Decimal(price), city=city, stock=stock,
                provider_name="TEST PROVIDER",
            )
        )
        added_f += 1

    added_d = 0
    for code, full_name, spec, city, clinic, fee, slots in DOCTORS:
        if db.query(MockDoctorProvider).filter(MockDoctorProvider.code == code).first():
            continue
        db.add(
            MockDoctorProvider(
                code=code, full_name=full_name, specialization=spec, city=city,
                clinic=clinic, consultation_fee=Decimal(fee), slot_times=slots,
                provider_name="TEST PROVIDER",
            )
        )
        added_d += 1

    db.commit()
    logger.info("Seed complete: %s flowers, %s doctors added", added_f, added_d)
    return {"flowers_added": added_f, "doctors_added": added_d}
