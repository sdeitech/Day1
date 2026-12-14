"""Database models: a permanent record of every tool execution (audit) and every confirmed booking.

Conversation and task state live in Redis (or memory in development); this database is the long-term record.
Development uses SQLite. Production uses MySQL or PostgreSQL via DATABASE_URL, with the schema created by
`alembic upgrade head` (see database/migrations)."""
from __future__ import annotations

import logging
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, Integer, String, Text, create_engine, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column
from sqlalchemy.pool import StaticPool

log = logging.getLogger(__name__)


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class AuditRecord(Base):
    """One row per tool execution: who ran what, whether it was confirmed, and whether it worked.
    Tool inputs are not stored, so no personal details end up in the audit trail."""

    __tablename__ = "audit_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)
    tool: Mapped[str] = mapped_column(String(64), index=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    conversation_id: Mapped[str] = mapped_column(String(64))
    task_id: Mapped[str] = mapped_column(String(64), index=True)
    confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    success: Mapped[bool] = mapped_column(Boolean)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)


class BookingRecord(Base):
    """A booking the provider confirmed. task_id is unique, so one task can never hold two bookings."""

    __tablename__ = "bookings"

    confirmation_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    task_id: Mapped[str] = mapped_column(String(64), unique=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    conversation_id: Mapped[str] = mapped_column(String(64))
    booking_type: Mapped[str] = mapped_column(String(32))
    provider: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(32))
    details: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)


class Database:
    def __init__(self, url: str):
        sqlite = url.startswith("sqlite")
        kw = {"connect_args": {"check_same_thread": False}} if sqlite else {"pool_pre_ping": True}
        if url in ("sqlite://", "sqlite:///:memory:"):
            kw["poolclass"] = StaticPool  # one shared in-memory database (tests)
        self.engine = create_engine(url, **kw)
        if sqlite:  # development convenience; MySQL/PostgreSQL use Alembic migrations
            Base.metadata.create_all(self.engine)

    def ping(self) -> bool:
        try:
            with self.engine.connect() as c:
                c.exec_driver_sql("SELECT 1")
            return True
        except Exception:
            return False

    def record_tool_run(self, *, tool: str, user_id: str, conversation_id: str, task_id: str,
                        confirmed: bool, success: bool, error: str | None) -> None:
        with Session(self.engine) as s, s.begin():
            s.add(AuditRecord(tool=tool, user_id=user_id, conversation_id=conversation_id, task_id=task_id,
                              confirmed=confirmed, success=success, error=error))

    def record_booking(self, *, task_id: str, user_id: str, conversation_id: str, data: dict) -> None:
        with Session(self.engine) as s, s.begin():
            if s.get(BookingRecord, data["confirmation_id"]) is not None:
                return  # already recorded (idempotent replay)
            s.add(BookingRecord(confirmation_id=data["confirmation_id"], task_id=task_id, user_id=user_id,
                                conversation_id=conversation_id, booking_type=data.get("type", ""),
                                provider=data.get("provider", ""), status=data["status"], details=data))

    def bookings_for(self, user_id: str) -> list[dict]:
        with Session(self.engine) as s:
            rows = s.scalars(select(BookingRecord).where(BookingRecord.user_id == user_id)
                             .order_by(BookingRecord.created_at.desc())).all()
            return [{"confirmation_id": r.confirmation_id, "task_id": r.task_id, "type": r.booking_type,
                     "status": r.status, "details": r.details, "created_at": r.created_at.isoformat()} for r in rows]

    def audit_for_task(self, task_id: str) -> list[AuditRecord]:
        with Session(self.engine) as s:
            return list(s.scalars(select(AuditRecord).where(AuditRecord.task_id == task_id).order_by(AuditRecord.id)))
