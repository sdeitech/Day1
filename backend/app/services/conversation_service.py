"""Persistent conversation records (Postgres) — sessions, transcripts, handover, retention."""
from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy import delete, func, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.timeutils import utcnow
from app.models import ConversationMessage, ConversationSession, MessageRole, SessionStatus


async def create_session(
    db: AsyncSession, *, clinic_id: uuid.UUID, recording_consent: bool, transcript_consent: bool,
    user_agent: str | None,
) -> ConversationSession:
    session = ConversationSession(
        clinic_id=clinic_id, recording_consent=recording_consent, transcript_consent=transcript_consent,
        consent_given_at=utcnow(), user_agent=(user_agent or "")[:400] or None,
    )
    db.add(session)
    await db.commit()
    await db.refresh(session)
    return session


async def get_session(db: AsyncSession, session_id: uuid.UUID) -> ConversationSession | None:
    return await db.get(ConversationSession, session_id)


async def add_message(
    db: AsyncSession, session_id: uuid.UUID, role: MessageRole, content: str | None,
    tool_name: str | None = None, tool_payload: dict | None = None,
) -> None:
    db.add(ConversationMessage(session_id=session_id, role=role, content=content, tool_name=tool_name, tool_payload=tool_payload))
    await db.execute(
        update(ConversationSession).where(ConversationSession.id == session_id).values(last_activity_at=func.now())
    )
    await db.commit()


async def set_patient(db: AsyncSession, session_id: uuid.UUID, patient_id: uuid.UUID) -> None:
    await db.execute(update(ConversationSession).where(ConversationSession.id == session_id).values(patient_id=patient_id))
    await db.commit()


async def flag_emergency(db: AsyncSession, session_id: uuid.UUID) -> None:
    await db.execute(update(ConversationSession).where(ConversationSession.id == session_id).values(emergency_flagged=True))
    await db.commit()


async def request_handover(db: AsyncSession, session_id: uuid.UUID, reason: str) -> None:
    await db.execute(
        update(ConversationSession)
        .where(ConversationSession.id == session_id)
        .values(status=SessionStatus.HANDED_OVER, handover_requested_at=utcnow(), handover_reason=reason[:1000])
    )
    await db.commit()


async def end_session(db: AsyncSession, session_id: uuid.UUID) -> None:
    await db.execute(
        update(ConversationSession)
        .where(ConversationSession.id == session_id, ConversationSession.status == SessionStatus.ACTIVE)
        .values(status=SessionStatus.ENDED, ended_at=utcnow())
    )
    await db.commit()


async def purge_expired_transcripts(db: AsyncSession, retention_days: int) -> int:
    """Delete transcript messages older than the retention window. Audio is never stored."""
    cutoff = utcnow() - timedelta(days=retention_days)
    result = await db.execute(delete(ConversationMessage).where(ConversationMessage.created_at < cutoff))
    await db.execute(
        update(ConversationSession)
        .where(ConversationSession.status == SessionStatus.ACTIVE, ConversationSession.last_activity_at < cutoff)
        .values(status=SessionStatus.EXPIRED, ended_at=utcnow())
    )
    await db.commit()
    return result.rowcount or 0
