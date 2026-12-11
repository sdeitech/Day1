"""Patient lookup, identity verification and registration."""
from __future__ import annotations

import difflib
import re
from datetime import date

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import ConflictError, DomainError
from app.models import Patient


def normalize_phone(raw: str) -> str:
    """Digits only; strips the default country code / trunk prefix so '+91 98765-43210' == '9876543210'."""
    digits = re.sub(r"\D", "", raw or "")
    cc = get_settings().default_country_code
    if cc and len(digits) > 10 and digits.startswith(cc) and len(digits) - len(cc) == 10:
        digits = digits[len(cc):]
    digits = digits.lstrip("0") if len(digits) == 11 else digits
    if not 7 <= len(digits) <= 15:
        raise DomainError("invalid_phone", "That phone number doesn't look valid. Please provide the full number.")
    return digits


def _name_tokens(name: str) -> list[str]:
    return [t for t in re.sub(r"[^a-z ]", " ", name.lower()).split() if t]


def names_match(given: str, stored: str) -> bool:
    """Lenient match tolerant of speech-to-text spelling: any given token ~ any stored token."""
    given_t, stored_t = _name_tokens(given), _name_tokens(stored)
    if not given_t or not stored_t:
        return False
    return any(difflib.SequenceMatcher(None, g, s).ratio() >= 0.8 for g in given_t for s in stored_t)


async def find_by_phone(db: AsyncSession, phone: str) -> Patient | None:
    return (await db.execute(select(Patient).where(Patient.phone == normalize_phone(phone)))).scalar_one_or_none()


async def verify_identity(db: AsyncSession, *, phone: str, full_name: str) -> Patient | None:
    """Return the patient only when both phone and name match; never reveals which part failed."""
    patient = await find_by_phone(db, phone)
    if patient and names_match(full_name, patient.full_name):
        return patient
    return None


async def register_patient(
    db: AsyncSession, *, full_name: str, phone: str, email: str | None = None, date_of_birth: date | None = None
) -> tuple[Patient, bool]:
    """Create a patient. Returns (patient, created). An existing record is returned only if the name matches."""
    full_name = " ".join(full_name.split()).strip()
    if len(full_name) < 2:
        raise DomainError("invalid_name", "Please provide the patient's name.")
    normalized = normalize_phone(phone)
    existing = await find_by_phone(db, normalized)
    if existing:
        if names_match(full_name, existing.full_name):
            return existing, False
        raise ConflictError(
            "phone_registered_to_other_name",
            "This phone number is already registered under a different name. A receptionist must verify it.",
        )
    patient = Patient(full_name=full_name.title(), phone=normalized, email=email, date_of_birth=date_of_birth)
    db.add(patient)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing = await find_by_phone(db, normalized)
        if existing and names_match(full_name, existing.full_name):
            return existing, False
        raise ConflictError("phone_registered_to_other_name", "Phone number already registered.") from None
    await db.refresh(patient)
    return patient, True
