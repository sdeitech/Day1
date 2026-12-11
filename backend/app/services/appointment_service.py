"""Appointment business logic. Every operation is a single DB transaction with atomic slot reservation.

Double-booking protection is layered:
1. The slot is claimed with a conditional UPDATE (status AVAILABLE -> BOOKED); only one transaction can win.
2. The patient row is locked (SELECT ... FOR UPDATE) so one patient cannot race two overlapping bookings.
3. A partial unique index guarantees at most one BOOKED appointment per slot at the database level.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.errors import ConflictError, DomainError, NotFoundError
from app.core.timeutils import spoken_date, spoken_time, utcnow
from app.models import (
    ActorType, Appointment, AppointmentSlot, AppointmentSource, AppointmentStatus, AuditAction, Doctor, Patient,
    SlotStatus,
)
from app.services.audit_service import record_appointment_audit


@dataclass(frozen=True)
class Actor:
    type: ActorType
    ref: str | None = None
    session_id: uuid.UUID | None = None


def _snapshot(appt: Appointment) -> dict:
    return {
        "status": appt.status.value,
        "doctor_id": appt.doctor_id,
        "slot_id": appt.slot_id,
        "start_at": appt.start_at.isoformat(),
        "end_at": appt.end_at.isoformat(),
    }


async def _claim_slot(db: AsyncSession, slot_id: int, lead_minutes: int) -> AppointmentSlot:
    """Atomically flip a slot AVAILABLE -> BOOKED. Raises ConflictError if someone else holds it."""
    earliest = utcnow() + timedelta(minutes=lead_minutes)
    result = await db.execute(
        update(AppointmentSlot)
        .where(
            AppointmentSlot.id == slot_id,
            AppointmentSlot.status == SlotStatus.AVAILABLE,
            AppointmentSlot.start_at >= earliest,
        )
        .values(status=SlotStatus.BOOKED, updated_at=func.now())
        .returning(AppointmentSlot.id)
    )
    if result.scalar_one_or_none() is None:
        exists = await db.get(AppointmentSlot, slot_id)
        if exists is None:
            raise NotFoundError("slot_not_found", "That appointment slot does not exist.")
        raise ConflictError("slot_unavailable", "Sorry, that slot is no longer available.")
    slot = (
        await db.execute(
            select(AppointmentSlot)
            .options(selectinload(AppointmentSlot.doctor))
            .where(AppointmentSlot.id == slot_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    if not slot.doctor.is_active:
        raise ConflictError("doctor_inactive", "That doctor is not currently taking appointments.")
    return slot


async def _release_slot(db: AsyncSession, slot_id: int) -> None:
    await db.execute(
        update(AppointmentSlot)
        .where(AppointmentSlot.id == slot_id, AppointmentSlot.status == SlotStatus.BOOKED)
        .values(status=SlotStatus.AVAILABLE, updated_at=func.now())
    )


async def _assert_no_patient_overlap(
    db: AsyncSession, patient_id: uuid.UUID, start: datetime, end: datetime, exclude: uuid.UUID | None = None
) -> None:
    stmt = select(Appointment.appointment_code).where(
        Appointment.patient_id == patient_id,
        Appointment.status == AppointmentStatus.BOOKED,
        Appointment.start_at < end,
        Appointment.end_at > start,
    )
    if exclude is not None:
        stmt = stmt.where(Appointment.id != exclude)
    clash = (await db.execute(stmt)).scalars().first()
    if clash:
        raise ConflictError(
            "patient_has_overlapping_appointment",
            f"The patient already has appointment {clash} at that time.",
            details={"appointment_code": clash},
        )


async def _load(db: AsyncSession, *, code: str | None = None, appt_id: uuid.UUID | None = None,
                for_update: bool = False) -> Appointment:
    stmt = select(Appointment)
    stmt = stmt.where(Appointment.appointment_code == code.upper().strip()) if code else stmt.where(Appointment.id == appt_id)
    if for_update:
        stmt = stmt.with_for_update()
    appt = (await db.execute(stmt)).scalar_one_or_none()
    if appt is None:
        raise NotFoundError("appointment_not_found", "No appointment found with that reference.")
    return appt


async def get_appointment(db: AsyncSession, *, code: str | None = None, appt_id: uuid.UUID | None = None) -> Appointment:
    stmt = select(Appointment).options(
        selectinload(Appointment.doctor).selectinload(Doctor.specialty), selectinload(Appointment.patient)
    )
    stmt = stmt.where(Appointment.appointment_code == code.upper().strip()) if code else stmt.where(Appointment.id == appt_id)
    appt = (await db.execute(stmt.execution_options(populate_existing=True))).scalar_one_or_none()
    if appt is None:
        raise NotFoundError("appointment_not_found", "No appointment found with that reference.")
    return appt


async def list_patient_appointments(
    db: AsyncSession, patient_id: uuid.UUID, *, upcoming_only: bool = True
) -> list[Appointment]:
    stmt = (
        select(Appointment)
        .options(selectinload(Appointment.doctor).selectinload(Doctor.specialty))
        .where(Appointment.patient_id == patient_id)
        .order_by(Appointment.start_at)
    )
    if upcoming_only:
        stmt = stmt.where(Appointment.status == AppointmentStatus.BOOKED, Appointment.start_at >= utcnow())
    return list((await db.execute(stmt)).scalars())


async def book_appointment(
    db: AsyncSession,
    *,
    slot_id: int,
    patient_id: uuid.UUID,
    actor: Actor,
    source: AppointmentSource,
    reason: str | None = None,
    lead_minutes: int = 0,
) -> Appointment:
    try:
        patient = (await db.execute(select(Patient).where(Patient.id == patient_id).with_for_update())).scalar_one_or_none()
        if patient is None:
            raise NotFoundError("patient_not_found", "Patient record not found.")
        slot = await _claim_slot(db, slot_id, lead_minutes)
        await _assert_no_patient_overlap(db, patient_id, slot.start_at, slot.end_at)
        seq = (await db.execute(text("SELECT nextval('appointment_code_seq')"))).scalar_one()
        appt = Appointment(
            appointment_code=f"APT-{seq}", patient_id=patient_id, doctor_id=slot.doctor_id, slot_id=slot.id,
            start_at=slot.start_at, end_at=slot.end_at, status=AppointmentStatus.BOOKED,
            reason=(reason or None), source=source, session_id=actor.session_id,
        )
        db.add(appt)
        await db.flush()
        record_appointment_audit(
            db, appointment_id=appt.id, action=AuditAction.CREATED, actor_type=actor.type, actor_ref=actor.ref,
            session_id=actor.session_id, new=_snapshot(appt),
        )
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise ConflictError("slot_unavailable", "Sorry, that slot was just taken.") from None
    except Exception:
        await db.rollback()
        raise
    return await get_appointment(db, appt_id=appt.id)


def _assert_modifiable(appt: Appointment) -> None:
    if appt.status != AppointmentStatus.BOOKED:
        raise ConflictError("appointment_not_active", f"This appointment is {appt.status.value.lower()} and cannot be changed.")
    if appt.start_at <= utcnow():
        raise ConflictError("appointment_in_past", "This appointment time has already passed.")


async def reschedule_appointment(
    db: AsyncSession, *, code: str, new_slot_id: int, actor: Actor, lead_minutes: int = 0,
    expected_patient_id: uuid.UUID | None = None,
) -> Appointment:
    try:
        appt = await _load(db, code=code, for_update=True)
        if expected_patient_id is not None and appt.patient_id != expected_patient_id:
            raise NotFoundError("appointment_not_found", "No appointment found with that reference.")
        _assert_modifiable(appt)
        if appt.slot_id == new_slot_id:
            raise DomainError("same_slot", "The appointment is already at that time.")
        previous = _snapshot(appt)
        old_slot_id = appt.slot_id
        slot = await _claim_slot(db, new_slot_id, lead_minutes)
        await _assert_no_patient_overlap(db, appt.patient_id, slot.start_at, slot.end_at, exclude=appt.id)
        appt.slot_id, appt.doctor_id = slot.id, slot.doctor_id
        appt.start_at, appt.end_at = slot.start_at, slot.end_at
        appt.reschedule_count += 1
        await db.flush()
        await _release_slot(db, old_slot_id)
        record_appointment_audit(
            db, appointment_id=appt.id, action=AuditAction.RESCHEDULED, actor_type=actor.type, actor_ref=actor.ref,
            session_id=actor.session_id, previous=previous, new=_snapshot(appt),
        )
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise ConflictError("slot_unavailable", "Sorry, that slot was just taken.") from None
    except Exception:
        await db.rollback()
        raise
    return await get_appointment(db, appt_id=appt.id)


async def cancel_appointment(
    db: AsyncSession, *, code: str, actor: Actor, reason: str | None = None,
    expected_patient_id: uuid.UUID | None = None,
) -> Appointment:
    try:
        appt = await _load(db, code=code, for_update=True)
        if expected_patient_id is not None and appt.patient_id != expected_patient_id:
            raise NotFoundError("appointment_not_found", "No appointment found with that reference.")
        _assert_modifiable(appt)
        previous = _snapshot(appt)
        appt.status = AppointmentStatus.CANCELLED
        appt.cancelled_at = utcnow()
        appt.cancellation_reason = reason or None
        await db.flush()
        await _release_slot(db, appt.slot_id)
        record_appointment_audit(
            db, appointment_id=appt.id, action=AuditAction.CANCELLED, actor_type=actor.type, actor_ref=actor.ref,
            session_id=actor.session_id, previous=previous, new={**_snapshot(appt), "reason": reason},
        )
        await db.commit()
    except Exception:
        await db.rollback()
        raise
    return await get_appointment(db, appt_id=appt.id)


def describe(appt: Appointment, tz: str) -> dict:
    """LLM/API friendly view of an appointment in clinic-local time (no other patients' data)."""
    local = appt.start_at.astimezone(ZoneInfo(tz))
    return {
        "appointment_id": appt.appointment_code,
        "status": appt.status.value,
        "doctor": appt.doctor.display_name,
        "doctor_id": appt.doctor_id,
        "specialty": appt.doctor.specialty.name,
        "date": local.date().isoformat(),
        "spoken_date": spoken_date(local),
        "time": spoken_time(local),
        "start_at": local.isoformat(),
        "reason": appt.reason,
    }
