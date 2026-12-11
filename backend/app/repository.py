"""Database queries used by the agent. Returns plain dicts so graph state stays JSON-friendly."""
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .config import get_settings
from .db import SessionLocal
from .models import Appointment, Doctor, Slot
from .seed import clinic_now


class SlotUnavailableError(Exception):
    pass


def _doctor_dict(d: Doctor) -> dict:
    return {
        "id": d.id,
        "name": d.name,
        "specialty": d.specialty,
        "qualification": d.qualification,
        "experience_years": d.experience_years,
        "consultation_fee": d.consultation_fee,
    }


def find_doctors(specialties: list[str]) -> list[dict]:
    with SessionLocal() as session:
        doctors = session.scalars(
            select(Doctor).where(Doctor.specialty.in_(specialties)).order_by(Doctor.specialty, Doctor.id)
        ).all()
        return [_doctor_dict(d) for d in doctors]


def open_slots(doctor_ids: list[int]) -> list[dict]:
    """Earliest open future slots, grouped per doctor."""
    limit = get_settings().max_slots_per_doctor
    now = clinic_now()
    groups = []
    with SessionLocal() as session:
        for doctor in session.scalars(select(Doctor).where(Doctor.id.in_(doctor_ids)).order_by(Doctor.id)):
            slots = session.scalars(
                select(Slot)
                .where(Slot.doctor_id == doctor.id, Slot.is_booked.is_(False), Slot.start_time > now)
                .order_by(Slot.start_time)
                .limit(limit)
            ).all()
            groups.append({
                "doctor_id": doctor.id,
                "doctor_name": doctor.name,
                "specialty": doctor.specialty,
                "slots": [{"id": s.id, "start": s.start_time.isoformat()} for s in slots],
            })
    return groups


def book_slot(slot_id: int, patient_name: str, patient_phone: str, symptoms: str) -> dict:
    """Atomically book a slot. Raises SlotUnavailableError if it was taken or has passed."""
    try:
        with SessionLocal.begin() as session:
            slot = session.scalars(select(Slot).where(Slot.id == slot_id).with_for_update()).one_or_none()
            if slot is None or slot.is_booked or slot.start_time <= clinic_now():
                raise SlotUnavailableError()
            slot.is_booked = True
            appt = Appointment(
                slot_id=slot.id,
                doctor_id=slot.doctor_id,
                patient_name=patient_name,
                patient_phone=patient_phone,
                symptoms=symptoms,
            )
            session.add(appt)
            session.flush()
            doctor = session.get(Doctor, slot.doctor_id)
            return {
                "appointment_id": appt.id,
                "doctor_name": doctor.name,
                "specialty": doctor.specialty,
                "start": slot.start_time.isoformat(),
                "duration_minutes": slot.duration_minutes,
                "consultation_fee": doctor.consultation_fee,
                "patient_name": patient_name,
                "patient_phone": patient_phone,
            }
    except IntegrityError as exc:  # unique slot_id: someone else booked it concurrently
        raise SlotUnavailableError() from exc
