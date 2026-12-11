from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.models import Clinic


async def get_clinic(db: AsyncSession, code: str) -> Clinic:
    clinic = (await db.execute(select(Clinic).where(Clinic.code == code, Clinic.is_active.is_(True)))).scalar_one_or_none()
    if clinic is None:
        raise NotFoundError("clinic_not_found", f"Clinic '{code}' is not configured. Run the seed script.")
    return clinic


async def get_clinic_by_id(db: AsyncSession, clinic_id) -> Clinic:
    clinic = await db.get(Clinic, clinic_id)
    if clinic is None:
        raise NotFoundError("clinic_not_found", "Clinic not found")
    return clinic
