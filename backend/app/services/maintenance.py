"""Periodic jobs: keep bookable slots materialised ahead, and enforce transcript retention."""
from __future__ import annotations

import asyncio
import logging

from app.core.config import get_settings
from app.db.session import get_sessionmaker
from app.services.clinic_service import get_clinic
from app.services.conversation_service import purge_expired_transcripts
from app.services.slot_service import generate_slots

log = logging.getLogger(__name__)


async def run_maintenance_once() -> None:
    settings = get_settings()
    async with get_sessionmaker()() as db:
        try:
            clinic = await get_clinic(db, settings.clinic_code)
            await generate_slots(db, clinic, settings.slot_horizon_days)
        except Exception:
            log.exception("Slot generation failed (has the seed script been run?)")
            await db.rollback()
        try:
            purged = await purge_expired_transcripts(db, settings.transcript_retention_days)
            if purged:
                log.info("Purged %d transcript messages past retention", purged)
        except Exception:
            log.exception("Transcript retention purge failed")


async def maintenance_loop(interval_seconds: int = 3600) -> None:
    while True:
        await run_maintenance_once()
        await asyncio.sleep(interval_seconds)
