"""Staff/integration appointment API (Bearer STAFF_API_KEY). Same business rules as the voice agent."""
from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import current_clinic
from app.core.security import require_staff
from app.db.session import get_db
from app.models import ActorType, Appointment, AppointmentSource, Clinic
from app.schemas.api import AppointmentCreate, AppointmentOut, CancelIn, RescheduleIn
from app.services import appointment_service as appts
from app.services import patient_service

router = APIRouter(prefix="/api/appointments", tags=["appointments"], dependencies=[Depends(require_staff)])
STAFF = appts.Actor(type=ActorType.STAFF, ref="staff-api")


def _out(appt: Appointment, clinic: Clinic) -> AppointmentOut:
    return AppointmentOut(**appts.describe(appt, clinic.timezone), patient_name=appt.patient.full_name)


@router.post("", response_model=AppointmentOut, status_code=status.HTTP_201_CREATED)
async def create(body: AppointmentCreate, db: AsyncSession = Depends(get_db), clinic: Clinic = Depends(current_clinic)):
    patient, _ = await patient_service.register_patient(
        db, full_name=body.patient.full_name, phone=body.patient.phone, email=body.patient.email,
        date_of_birth=body.patient.date_of_birth,
    )
    appt = await appts.book_appointment(
        db, slot_id=body.slot_id, patient_id=patient.id, actor=STAFF, source=AppointmentSource.STAFF, reason=body.reason,
    )
    return _out(appt, clinic)


@router.get("/{code}", response_model=AppointmentOut)
async def get(code: str, db: AsyncSession = Depends(get_db), clinic: Clinic = Depends(current_clinic)):
    return _out(await appts.get_appointment(db, code=code), clinic)


@router.patch("/{code}/reschedule", response_model=AppointmentOut)
async def reschedule(code: str, body: RescheduleIn, db: AsyncSession = Depends(get_db),
                     clinic: Clinic = Depends(current_clinic)):
    return _out(await appts.reschedule_appointment(db, code=code, new_slot_id=body.new_slot_id, actor=STAFF), clinic)


@router.patch("/{code}/cancel", response_model=AppointmentOut)
async def cancel(code: str, body: CancelIn, db: AsyncSession = Depends(get_db), clinic: Clinic = Depends(current_clinic)):
    return _out(await appts.cancel_appointment(db, code=code, actor=STAFF, reason=body.reason), clinic)
