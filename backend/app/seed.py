"""Creates tables, demo doctors, and keeps rolling open slots for the next N days."""
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from .config import get_settings
from .db import Base, SessionLocal, engine
from .models import Doctor, Slot

DOCTORS = [
    ("Dr. Anil Mehra", "General Physician", "MBBS, MD", 14, 500),
    ("Dr. Kavya Rao", "General Physician", "MBBS", 7, 400),
    ("Dr. Rohan Kapoor", "Cardiologist", "MBBS, MD, DM (Cardiology)", 18, 1200),
    ("Dr. Sneha Iyer", "Cardiologist", "MBBS, MD, DM (Cardiology)", 10, 1000),
    ("Dr. Priya Nair", "Dermatologist", "MBBS, MD (Dermatology)", 9, 800),
    ("Dr. Arjun Bhatia", "Dermatologist", "MBBS, DVD", 6, 700),
    ("Dr. Vikram Sethi", "Orthopedic", "MBBS, MS (Ortho)", 16, 900),
    ("Dr. Neha Joshi", "Orthopedic", "MBBS, MS (Ortho)", 8, 800),
    ("Dr. Sameer Khan", "ENT Specialist", "MBBS, MS (ENT)", 12, 700),
    ("Dr. Ananya Das", "ENT Specialist", "MBBS, DLO", 5, 600),
    ("Dr. Meera Pillai", "Pediatrician", "MBBS, MD (Pediatrics)", 15, 700),
    ("Dr. Karan Malhotra", "Pediatrician", "MBBS, DCH", 6, 600),
    ("Dr. Ritu Saxena", "Neurologist", "MBBS, MD, DM (Neurology)", 13, 1100),
    ("Dr. Aditya Verma", "Neurologist", "MBBS, MD, DM (Neurology)", 9, 1000),
    ("Dr. Farhan Ali", "Gastroenterologist", "MBBS, MD, DM (Gastro)", 11, 1000),
    ("Dr. Pooja Desai", "Gastroenterologist", "MBBS, MD, DM (Gastro)", 7, 900),
]

# Mon-Sat, 10:00-13:00 and 15:00-18:00, 30-minute slots
SESSIONS = [(time(10, 0), time(13, 0)), (time(15, 0), time(18, 0))]


def clinic_now() -> datetime:
    """Current clinic-local time as a naive datetime (matches Slot.start_time)."""
    return datetime.now(ZoneInfo(get_settings().clinic_timezone)).replace(tzinfo=None)


def init_db() -> None:
    Base.metadata.create_all(engine)
    settings = get_settings()
    with SessionLocal.begin() as session:
        if session.scalar(select(Doctor.id).limit(1)) is None:
            session.add_all(
                Doctor(name=n, specialty=s, qualification=q, experience_years=e, consultation_fee=f)
                for n, s, q, e, f in DOCTORS
            )
            session.flush()

        doctor_ids = session.scalars(select(Doctor.id)).all()
        today = clinic_now().date()
        rows = []
        for day_offset in range(settings.slot_days_ahead):
            day = today + timedelta(days=day_offset)
            if day.weekday() == 6:  # Sunday closed
                continue
            for start, end in SESSIONS:
                t = datetime.combine(day, start)
                while t < datetime.combine(day, end):
                    rows.extend({"doctor_id": d, "start_time": t, "duration_minutes": 30} for d in doctor_ids)
                    t += timedelta(minutes=30)
        if rows:
            session.execute(insert(Slot).values(rows).on_conflict_do_nothing(constraint="uq_slot_doctor_time"))
