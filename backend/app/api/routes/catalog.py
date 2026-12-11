"""Public, read-only clinic catalogue: specialties, doctors, availability."""
from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_clinic
from app.core.config import Settings, get_settings
from app.core.errors import DomainError
from app.core.timeutils import spoken_time
from app.db.session import get_db
from app.models import Clinic
from app.schemas.api import AvailabilityOut, DoctorOut, SlotOut, SpecialtyOut
from app.services import doctor_service, slot_service, specialty_service

router = APIRouter(prefix="/api", tags=["catalog"])


@router.get("/clinic")
async def clinic_info(clinic: Clinic = Depends(current_clinic)) -> dict:
    return {"name": clinic.name, "phone": clinic.phone, "address": clinic.address, "timezone": clinic.timezone,
            "emergency_number": clinic.emergency_number}


@router.get("/specialties", response_model=list[SpecialtyOut])
async def specialties(db: AsyncSession = Depends(get_db)):
    return [SpecialtyOut(id=s.id, code=s.code, name=s.name, description=s.description)
            for s in await specialty_service.list_specialties(db)]


async def _specialty_id(db: AsyncSession, specialty: str | None) -> int | None:
    if not specialty:
        return None
    sp = await specialty_service.resolve_specialty(db, specialty)
    if sp is None:
        raise DomainError("unknown_specialty", f"No specialty matches '{specialty}'", status_code=404)
    return sp.id


@router.get("/doctors", response_model=list[DoctorOut])
async def doctors(
    specialty: str | None = Query(default=None, description="Specialty code, name or lay term"),
    db: AsyncSession = Depends(get_db), clinic: Clinic = Depends(current_clinic),
):
    items = await doctor_service.list_doctors(db, clinic.id, await _specialty_id(db, specialty))
    return [
        DoctorOut(id=d.id, name=d.display_name, full_name=d.full_name, specialty=d.specialty.name,
                  specialty_code=d.specialty.code, qualifications=d.qualifications, languages=d.languages or [],
                  years_experience=d.years_experience, weekly_schedule=doctor_service.describe_schedule(d))
        for d in items
    ]


@router.get("/doctors/availability", response_model=AvailabilityOut)
async def availability(
    date_: date = Query(alias="date"),
    specialty: str | None = None,
    doctor_id: int | None = None,
    time_preference: str | None = Query(default=None, pattern="^(morning|afternoon|evening|any)$"),
    db: AsyncSession = Depends(get_db), clinic: Clinic = Depends(current_clinic),
    settings: Settings = Depends(get_settings),
):
    pref = None if time_preference in (None, "any") else time_preference
    slots = await slot_service.find_available_slots(
        db, clinic, day=date_, specialty_id=await _specialty_id(db, specialty), doctor_id=doctor_id,
        time_preference=pref, lead_minutes=settings.min_booking_lead_minutes,
    )
    return AvailabilityOut(
        date=date_, timezone=clinic.timezone,
        slots=[SlotOut(slot_id=s.slot_id, doctor_id=s.doctor_id, doctor=s.doctor_name, specialty=s.specialty,
                       start_at=s.start_at.isoformat(), end_at=s.end_at.isoformat(), time=spoken_time(s.start_at))
               for s in slots],
    )
