"""Materialises bookable slots from doctor schedules and queries real availability."""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import and_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.timeutils import TIME_WINDOWS, local_day_bounds, utcnow
from app.models import AppointmentSlot, Clinic, Doctor, DoctorAvailability, SlotStatus

log = logging.getLogger(__name__)


async def generate_slots(db: AsyncSession, clinic: Clinic, days: int, start: date | None = None) -> int:
    """Idempotently create AVAILABLE slots for the next `days` days. Returns rows inserted."""
    zone = ZoneInfo(clinic.timezone)
    start = start or datetime.now(zone).date()
    stmt = (
        select(DoctorAvailability)
        .join(Doctor)
        .where(Doctor.clinic_id == clinic.id, Doctor.is_active.is_(True), DoctorAvailability.is_active.is_(True))
    )
    schedules = list((await db.execute(stmt)).scalars())
    rows: list[dict] = []
    for offset in range(days):
        day = start + timedelta(days=offset)
        for sch in schedules:
            if sch.weekday != day.isoweekday():
                continue
            if sch.effective_from and day < sch.effective_from:
                continue
            if sch.effective_to and day > sch.effective_to:
                continue
            cursor = datetime.combine(day, sch.start_time, tzinfo=zone)
            end = datetime.combine(day, sch.end_time, tzinfo=zone)
            step = timedelta(minutes=sch.slot_minutes)
            while cursor + step <= end:
                rows.append(
                    {"doctor_id": sch.doctor_id, "availability_id": sch.id, "start_at": cursor, "end_at": cursor + step}
                )
                cursor += step
    inserted = 0
    for i in range(0, len(rows), 1000):
        result = await db.execute(
            insert(AppointmentSlot)
            .values(rows[i : i + 1000])
            .on_conflict_do_nothing(index_elements=["doctor_id", "start_at"])
            .returning(AppointmentSlot.id)
        )
        inserted += len(result.all())
    await db.commit()
    if inserted:
        log.info("Generated %d new appointment slots for clinic %s", inserted, clinic.code)
    return inserted


@dataclass(frozen=True)
class SlotView:
    slot_id: int
    doctor_id: int
    doctor_name: str
    specialty: str
    start_at: datetime  # clinic-local
    end_at: datetime


async def find_available_slots(
    db: AsyncSession,
    clinic: Clinic,
    *,
    day: date,
    specialty_id: int | None = None,
    doctor_id: int | None = None,
    time_preference: str | None = None,
    lead_minutes: int = 60,
    limit: int | None = None,
) -> list[SlotView]:
    zone = ZoneInfo(clinic.timezone)
    day_start, day_end = local_day_bounds(day, clinic.timezone)
    earliest = max(day_start, utcnow() + timedelta(minutes=lead_minutes))
    conditions = [
        AppointmentSlot.status == SlotStatus.AVAILABLE,
        AppointmentSlot.start_at >= earliest,
        AppointmentSlot.start_at < day_end,
        Doctor.clinic_id == clinic.id,
        Doctor.is_active.is_(True),
    ]
    if specialty_id is not None:
        conditions.append(Doctor.specialty_id == specialty_id)
    if doctor_id is not None:
        conditions.append(Doctor.id == doctor_id)
    stmt = (
        select(AppointmentSlot)
        .join(Doctor, AppointmentSlot.doctor_id == Doctor.id)
        .options(selectinload(AppointmentSlot.doctor).selectinload(Doctor.specialty))
        .where(and_(*conditions))
        .order_by(AppointmentSlot.start_at, Doctor.display_name)
    )
    slots = list((await db.execute(stmt)).scalars())
    window = TIME_WINDOWS.get((time_preference or "").lower())
    views: list[SlotView] = []
    for s in slots:
        local_start = s.start_at.astimezone(zone)
        if window and not (window[0] <= local_start.time() < window[1]):
            continue
        views.append(
            SlotView(
                slot_id=s.id, doctor_id=s.doctor_id, doctor_name=s.doctor.display_name,
                specialty=s.doctor.specialty.name, start_at=local_start, end_at=s.end_at.astimezone(zone),
            )
        )
    return views[:limit] if limit else views


async def next_available_dates(
    db: AsyncSession, clinic: Clinic, *, after: date, specialty_id: int | None, doctor_id: int | None,
    time_preference: str | None, lead_minutes: int, search_days: int = 14, max_dates: int = 3,
) -> list[date]:
    found: list[date] = []
    for offset in range(1, search_days + 1):
        day = after + timedelta(days=offset)
        if await find_available_slots(
            db, clinic, day=day, specialty_id=specialty_id, doctor_id=doctor_id,
            time_preference=time_preference, lead_minutes=lead_minutes, limit=1,
        ):
            found.append(day)
            if len(found) >= max_dates:
                break
    return found


async def get_slot(db: AsyncSession, slot_id: int) -> AppointmentSlot | None:
    stmt = (
        select(AppointmentSlot)
        .options(selectinload(AppointmentSlot.doctor).selectinload(Doctor.specialty))
        .where(AppointmentSlot.id == slot_id)
    )
    return (await db.execute(stmt)).scalar_one_or_none()


