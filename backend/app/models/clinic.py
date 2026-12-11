"""Clinics, specialties, doctors and their schedules."""
from __future__ import annotations

import uuid
from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, Date, DateTime, Enum, ForeignKey, Index, Integer, Numeric,
    SmallInteger, String, Text, Time, UniqueConstraint, text,
)
from sqlalchemy.dialects.postgresql import ARRAY, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin
from app.models.enums import SlotStatus


class Clinic(TimestampMixin, Base):
    __tablename__ = "clinics"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    timezone: Mapped[str] = mapped_column(String(64), server_default="Asia/Kolkata")
    phone: Mapped[str | None] = mapped_column(String(32))
    address: Mapped[str | None] = mapped_column(Text)
    emergency_number: Mapped[str] = mapped_column(String(32), server_default="112")
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))

    doctors: Mapped[list[Doctor]] = relationship(back_populates="clinic")


class Specialty(TimestampMixin, Base):
    __tablename__ = "specialties"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    code: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str | None] = mapped_column(Text)
    # Lay terms patients use, e.g. "cardiologist", "heart doctor".
    synonyms: Mapped[list[str]] = mapped_column(ARRAY(String), server_default=text("'{}'"))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))

    doctors: Mapped[list[Doctor]] = relationship(back_populates="specialty")


class Doctor(TimestampMixin, Base):
    __tablename__ = "doctors"
    __table_args__ = (Index("ix_doctors_specialty_active", "specialty_id", "is_active"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    clinic_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("clinics.id", ondelete="RESTRICT"), index=True)
    specialty_id: Mapped[int] = mapped_column(ForeignKey("specialties.id", ondelete="RESTRICT"))
    full_name: Mapped[str] = mapped_column(String(200))
    display_name: Mapped[str] = mapped_column(String(120))
    qualifications: Mapped[str | None] = mapped_column(String(300))
    bio: Mapped[str | None] = mapped_column(Text)
    languages: Mapped[list[str]] = mapped_column(ARRAY(String), server_default=text("'{}'"))
    years_experience: Mapped[int | None] = mapped_column(Integer)
    consultation_fee: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))

    clinic: Mapped[Clinic] = relationship(back_populates="doctors")
    specialty: Mapped[Specialty] = relationship(back_populates="doctors")
    availability: Mapped[list[DoctorAvailability]] = relationship(back_populates="doctor")


class DoctorAvailability(TimestampMixin, Base):
    """Recurring weekly working hours; concrete slots are materialised into appointment_slots."""

    __tablename__ = "doctor_availability"
    __table_args__ = (
        Index("ix_doctor_availability_doctor_weekday", "doctor_id", "weekday"),
        CheckConstraint("weekday BETWEEN 1 AND 7", name="ck_doctor_availability_weekday"),
        CheckConstraint("end_time > start_time", name="ck_doctor_availability_time_range"),
        CheckConstraint("slot_minutes BETWEEN 5 AND 240", name="ck_doctor_availability_slot_minutes"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("doctors.id", ondelete="CASCADE"))
    weekday: Mapped[int] = mapped_column(SmallInteger)  # ISO: 1=Mon .. 7=Sun
    start_time: Mapped[time] = mapped_column(Time)
    end_time: Mapped[time] = mapped_column(Time)
    slot_minutes: Mapped[int] = mapped_column(Integer, server_default="30")
    effective_from: Mapped[date | None] = mapped_column(Date)
    effective_to: Mapped[date | None] = mapped_column(Date)
    is_active: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))

    doctor: Mapped[Doctor] = relationship(back_populates="availability")


class AppointmentSlot(TimestampMixin, Base):
    __tablename__ = "appointment_slots"
    __table_args__ = (
        UniqueConstraint("doctor_id", "start_at", name="uq_appointment_slots_doctor_start"),
        Index("ix_appointment_slots_status_start", "status", "start_at"),
        Index("ix_appointment_slots_doctor_status_start", "doctor_id", "status", "start_at"),
        CheckConstraint("end_at > start_at", name="ck_appointment_slots_time_range"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("doctors.id", ondelete="CASCADE"))
    availability_id: Mapped[int | None] = mapped_column(ForeignKey("doctor_availability.id", ondelete="SET NULL"))
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    end_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[SlotStatus] = mapped_column(
        Enum(SlotStatus, name="slot_status"), server_default=SlotStatus.AVAILABLE.value
    )

    doctor: Mapped[Doctor] = relationship()
