from __future__ import annotations

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ActorType, AppointmentAuditHistory, AuditAction


def record_appointment_audit(
    db: AsyncSession,
    *,
    appointment_id: uuid.UUID,
    action: AuditAction,
    actor_type: ActorType,
    actor_ref: str | None = None,
    session_id: uuid.UUID | None = None,
    previous: dict | None = None,
    new: dict | None = None,
) -> None:
    """Adds an audit row to the caller's transaction (committed atomically with the change)."""
    db.add(
        AppointmentAuditHistory(
            appointment_id=appointment_id, action=action, actor_type=actor_type, actor_ref=actor_ref,
            session_id=session_id, previous_values=previous, new_values=new,
        )
    )
