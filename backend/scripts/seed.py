"""Seed the clinic catalogue: clinic, specialties, doctors and their weekly schedules.

Idempotent: re-running updates existing rows by their natural keys. Bookable slots are then generated from these
schedules (also by the API's background job). Usage:  python -m scripts.seed
"""
from __future__ import annotations

import asyncio
from datetime import time

from sqlalchemy import delete, select

from app.core.config import get_settings
from app.db.session import dispose_engine, get_sessionmaker
from app.models import Clinic, Doctor, DoctorAvailability, Specialty
from app.services.slot_service import generate_slots

CLINIC = {
    "name": "CityCare Multispeciality Clinic", "timezone": "Asia/Kolkata", "phone": "+91 22 4000 1234",
    "address": "12 Park Street, Mumbai", "emergency_number": "112",
}

SPECIALTIES = [
    ("cardiology", "Cardiology", "Heart and blood-vessel conditions.", ["cardiologist", "heart", "heart doctor", "heart specialist", "blood pressure"]),
    ("dermatology", "Dermatology", "Skin, hair and nail conditions.", ["dermatologist", "skin", "skin doctor", "hair", "acne"]),
    ("general_medicine", "General Medicine", "General health check-ups, fever, infections and routine care.", ["general physician", "gp", "family doctor", "physician", "general doctor", "fever", "checkup"]),
    ("pediatrics", "Pediatrics", "Health care for infants, children and teenagers.", ["pediatrician", "paediatrician", "child doctor", "kids doctor", "children"]),
    ("orthopedics", "Orthopedics", "Bones, joints, muscles and sports injuries.", ["orthopedic", "orthopaedic", "ortho", "bone doctor", "joint pain", "back pain"]),
    ("ent", "ENT", "Ear, nose and throat conditions.", ["ear nose throat", "ent specialist", "ear doctor", "throat"]),
    ("gynecology", "Gynecology", "Women's reproductive health.", ["gynecologist", "gynaecologist", "obgyn", "women's health"]),
]

# (full name, display name, specialty code, qualifications, years, languages, fee, [(weekdays, start, end, slot_minutes)])
DOCTORS = [
    ("Dr. Anil Sharma", "Dr. Sharma", "cardiology", "MBBS, MD, DM (Cardiology)", 18, ["English", "Hindi"], 1200,
     [((1, 2, 3, 4, 5), time(10, 0), time(13, 0), 30), ((1, 3, 5), time(14, 0), time(17, 0), 30)]),
    ("Dr. Meera Iyer", "Dr. Iyer", "cardiology", "MBBS, MD, DNB (Cardiology)", 11, ["English", "Tamil", "Hindi"], 1000,
     [((2, 4, 6), time(9, 0), time(12, 0), 30), ((2, 4), time(15, 0), time(18, 0), 30)]),
    ("Dr. Priya Nair", "Dr. Nair", "dermatology", "MBBS, MD (Dermatology)", 9, ["English", "Malayalam", "Hindi"], 800,
     [((1, 2, 4, 5), time(11, 0), time(14, 0), 20), ((6,), time(10, 0), time(13, 0), 20)]),
    ("Dr. Rahul Verma", "Dr. Verma", "general_medicine", "MBBS, MD (Internal Medicine)", 14, ["English", "Hindi"], 500,
     [((1, 2, 3, 4, 5, 6), time(9, 0), time(13, 0), 15), ((1, 2, 3, 4, 5), time(17, 0), time(20, 0), 15)]),
    ("Dr. Sana Khan", "Dr. Khan", "general_medicine", "MBBS, DNB (Family Medicine)", 7, ["English", "Hindi", "Urdu"], 500,
     [((1, 2, 3, 4, 5), time(14, 0), time(18, 0), 15)]),
    ("Dr. Arjun Mehta", "Dr. Mehta", "pediatrics", "MBBS, MD (Pediatrics)", 12, ["English", "Hindi", "Gujarati"], 700,
     [((1, 3, 5), time(10, 0), time(14, 0), 20), ((6,), time(9, 0), time(12, 0), 20)]),
    ("Dr. Vikram Rao", "Dr. Rao", "orthopedics", "MBBS, MS (Orthopedics)", 16, ["English", "Kannada", "Hindi"], 1000,
     [((2, 3, 4), time(10, 0), time(13, 0), 30), ((5,), time(15, 0), time(18, 0), 30)]),
    ("Dr. Neha Gupta", "Dr. Gupta", "ent", "MBBS, MS (ENT)", 8, ["English", "Hindi"], 700,
     [((1, 3, 5), time(15, 0), time(18, 0), 20)]),
    ("Dr. Kavita Desai", "Dr. Desai", "gynecology", "MBBS, MS (Obstetrics & Gynecology)", 15, ["English", "Hindi", "Marathi"], 900,
     [((1, 2, 4, 5), time(10, 0), time(13, 0), 30)]),
]


async def main() -> None:
    settings = get_settings()
    async with get_sessionmaker()() as db:
        clinic = (await db.execute(select(Clinic).where(Clinic.code == settings.clinic_code))).scalar_one_or_none()
        if clinic is None:
            clinic = Clinic(code=settings.clinic_code, **CLINIC)
            db.add(clinic)
        else:
            for k, v in CLINIC.items():
                setattr(clinic, k, v)
        await db.flush()

        by_code: dict[str, Specialty] = {}
        for code, name, desc, synonyms in SPECIALTIES:
            sp = (await db.execute(select(Specialty).where(Specialty.code == code))).scalar_one_or_none()
            if sp is None:
                sp = Specialty(code=code)
                db.add(sp)
            sp.name, sp.description, sp.synonyms = name, desc, synonyms
            by_code[code] = sp
        await db.flush()

        for full, display, sp_code, quals, years, langs, fee, schedule in DOCTORS:
            doc = (await db.execute(select(Doctor).where(Doctor.full_name == full, Doctor.clinic_id == clinic.id))).scalar_one_or_none()
            if doc is None:
                doc = Doctor(full_name=full, clinic_id=clinic.id)
                db.add(doc)
            doc.display_name, doc.specialty_id, doc.qualifications = display, by_code[sp_code].id, quals
            doc.years_experience, doc.languages, doc.consultation_fee = years, langs, fee
            doc.bio = f"{full} is a {by_code[sp_code].name.lower()} specialist with {years} years of experience."
            await db.flush()
            # Replace the weekly template (existing materialised slots are untouched).
            await db.execute(delete(DoctorAvailability).where(DoctorAvailability.doctor_id == doc.id))
            for weekdays, start, end, minutes in schedule:
                for wd in weekdays:
                    db.add(DoctorAvailability(doctor_id=doc.id, weekday=wd, start_time=start, end_time=end, slot_minutes=minutes))
        await db.commit()
        created = await generate_slots(db, clinic, settings.slot_horizon_days)
        print(f"Seeded clinic '{clinic.name}', {len(SPECIALTIES)} specialties, {len(DOCTORS)} doctors; {created} new slots.")
    await dispose_engine()


if __name__ == "__main__":
    asyncio.run(main())
