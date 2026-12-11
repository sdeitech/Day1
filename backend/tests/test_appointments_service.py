"""Business rules for appointment operations: atomic booking, reschedule, cancel, audit."""
from __future__ import annotations

import asyncio
import random

import pytest
from sqlalchemy import select

from app.core.errors import ConflictError
from app.db.session import get_sessionmaker
from app.models import (
    ActorType, AppointmentAuditHistory, AppointmentSlot, AppointmentSource, AppointmentStatus, SlotStatus,
)
from app.services import appointment_service as appts
from app.services import patient_service
from app.core.timeutils import utcnow

ACTOR = appts.Actor(type=ActorType.STAFF, ref="pytest")


def _phone() -> str:
    return "9" + "".join(random.choices("0123456789", k=9))


async def _free_slots(db, n: int, offset: int = 0) -> list[AppointmentSlot]:
    rows = (await db.execute(
        select(AppointmentSlot).where(AppointmentSlot.status == SlotStatus.AVAILABLE, AppointmentSlot.start_at > utcnow())
        .order_by(AppointmentSlot.start_at.desc()).offset(offset + random.randint(0, 200)).limit(n)
    )).scalars().all()
    return list(rows)


async def test_concurrent_double_booking_only_one_wins(db):
    (slot,) = await _free_slots(db, 1)
    p1, _ = await patient_service.register_patient(db, full_name="Ravi Kumar", phone=_phone())
    p2, _ = await patient_service.register_patient(db, full_name="Leela Das", phone=_phone())

    async def attempt(patient_id):
        async with get_sessionmaker()() as s:
            return await appts.book_appointment(s, slot_id=slot.id, patient_id=patient_id, actor=ACTOR,
                                                source=AppointmentSource.STAFF)

    results = await asyncio.gather(attempt(p1.id), attempt(p2.id), return_exceptions=True)
    successes = [r for r in results if not isinstance(r, Exception)]
    failures = [r for r in results if isinstance(r, Exception)]
    assert len(successes) == 1
    assert len(failures) == 1 and isinstance(failures[0], ConflictError)
    assert failures[0].code == "slot_unavailable"


async def test_reschedule_and_cancel_release_slots(db):
    a, b = await _free_slots(db, 2, offset=300)
    patient, _ = await patient_service.register_patient(db, full_name="Imran Shaikh", phone=_phone())
    appt = await appts.book_appointment(db, slot_id=a.id, patient_id=patient.id, actor=ACTOR, source=AppointmentSource.STAFF)
    appt_id, code = appt.id, appt.appointment_code

    moved = await appts.reschedule_appointment(db, code=appt.appointment_code, new_slot_id=b.id, actor=ACTOR)
    assert moved.slot_id == b.id and moved.reschedule_count == 1
    await db.refresh(a)
    await db.refresh(b)
    assert a.status == SlotStatus.AVAILABLE and b.status == SlotStatus.BOOKED

    cancelled = await appts.cancel_appointment(db, code=appt.appointment_code, actor=ACTOR, reason="travelling")
    assert cancelled.status == AppointmentStatus.CANCELLED
    await db.refresh(b)
    assert b.status == SlotStatus.AVAILABLE

    with pytest.raises(ConflictError):
        await appts.cancel_appointment(db, code=code, actor=ACTOR)

    actions = (await db.execute(
        select(AppointmentAuditHistory.action).where(AppointmentAuditHistory.appointment_id == appt_id)
        .order_by(AppointmentAuditHistory.id)
    )).scalars().all()
    assert [x.value for x in actions] == ["CREATED", "RESCHEDULED", "CANCELLED"]


async def test_patient_cannot_hold_overlapping_appointments(db):
    slots = (await db.execute(
        select(AppointmentSlot).where(AppointmentSlot.status == SlotStatus.AVAILABLE, AppointmentSlot.start_at > utcnow())
    )).scalars().all()
    by_time: dict = {}
    for s in slots:
        by_time.setdefault(s.start_at, []).append(s)
    pair = next(v for v in by_time.values() if len({x.doctor_id for x in v}) >= 2)
    patient, _ = await patient_service.register_patient(db, full_name="Tara Singh", phone=_phone())
    await appts.book_appointment(db, slot_id=pair[0].id, patient_id=patient.id, actor=ACTOR, source=AppointmentSource.STAFF)
    with pytest.raises(ConflictError) as exc:
        await appts.book_appointment(db, slot_id=pair[1].id, patient_id=patient.id, actor=ACTOR, source=AppointmentSource.STAFF)
    assert exc.value.code == "patient_has_overlapping_appointment"
    await db.refresh(pair[1])
    assert pair[1].status == SlotStatus.AVAILABLE  # rolled back


def test_phone_normalisation_and_name_matching():
    assert patient_service.normalize_phone("+91 98765-43210") == "9876543210"
    assert patient_service.normalize_phone("09876543210") == "9876543210"
    assert patient_service.names_match("Jon", "John Mathew")
    assert not patient_service.names_match("Priya", "John Mathew")
