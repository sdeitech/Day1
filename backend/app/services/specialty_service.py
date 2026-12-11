from __future__ import annotations

import difflib
import re

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Specialty


async def list_specialties(db: AsyncSession) -> list[Specialty]:
    stmt = select(Specialty).where(Specialty.is_active.is_(True)).order_by(Specialty.name)
    return list((await db.execute(stmt)).scalars())


def _norm(s: str) -> str:
    return re.sub(r"[^a-z ]", "", s.lower()).strip()


async def resolve_specialty(db: AsyncSession, term: str | None) -> Specialty | None:
    """Map free text ("cardiologist", "heart doctor", "skin") to a specialty."""
    if not term:
        return None
    needle = _norm(term)
    if not needle:
        return None
    specialties = await list_specialties(db)
    candidates: dict[str, Specialty] = {}
    for sp in specialties:
        for label in [sp.code, sp.name, *(sp.synonyms or [])]:
            candidates[_norm(label.replace("_", " "))] = sp
    if needle in candidates:
        return candidates[needle]
    for label, sp in candidates.items():
        if needle in label or label in needle:
            return sp
    match = difflib.get_close_matches(needle, list(candidates), n=1, cutoff=0.75)
    return candidates[match[0]] if match else None
