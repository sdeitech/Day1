from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.errors import NotFoundError
from app.models import Doctor


async def list_doctors(
    db: AsyncSession, clinic_id: uuid.UUID, specialty_id: int | None = None
) -> list[Doctor]:
    stmt = (
        select(Doctor)
        .options(selectinload(Doctor.specialty), selectinload(Doctor.availability))
        .where(Doctor.clinic_id == clinic_id, Doctor.is_active.is_(True))
        .order_by(Doctor.display_name)
    )
    if specialty_id is not None:
        stmt = stmt.where(Doctor.specialty_id == specialty_id)
    return list((await db.execute(stmt)).scalars())


async def get_doctor(db: AsyncSession, doctor_id: int, clinic_id: uuid.UUID | None = None) -> Doctor:
    stmt = (
        select(Doctor)
        .options(selectinload(Doctor.specialty), selectinload(Doctor.availability))
        .where(Doctor.id == doctor_id, Doctor.is_active.is_(True))
    )
    if clinic_id is not None:
        stmt = stmt.where(Doctor.clinic_id == clinic_id)
    doctor = (await db.execute(stmt)).scalar_one_or_none()
    if doctor is None:
        raise NotFoundError("doctor_not_found", f"No active doctor with id {doctor_id}")
    return doctor


async def find_doctor_by_name(db: AsyncSession, clinic_id: uuid.UUID, name: str) -> list[Doctor]:
    tokens = [t for t in name.lower().replace("dr.", "").replace("dr ", "").split() if len(t) > 1]
    doctors = await list_doctors(db, clinic_id)
    return [d for d in doctors if tokens and all(t in d.full_name.lower() for t in tokens)]


WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def describe_schedule(doctor: Doctor) -> list[str]:
    rows = sorted((a for a in doctor.availability if a.is_active), key=lambda a: (a.weekday, a.start_time))
    return [
        f"{WEEKDAYS[a.weekday - 1]} {a.start_time.strftime('%I:%M %p').lstrip('0')}"
        f"-{a.end_time.strftime('%I:%M %p').lstrip('0')}"
        for a in rows
    ]
