"""Request/response models for the REST API."""
from __future__ import annotations

from datetime import date
from typing import Any

from pydantic import BaseModel, Field


class ErrorBody(BaseModel):
    code: str
    message: str
    details: dict[str, Any] = Field(default_factory=dict)


class SpecialtyOut(BaseModel):
    id: int
    code: str
    name: str
    description: str | None


class DoctorOut(BaseModel):
    id: int
    name: str
    full_name: str
    specialty: str
    specialty_code: str
    qualifications: str | None
    languages: list[str]
    years_experience: int | None
    weekly_schedule: list[str]


class SlotOut(BaseModel):
    slot_id: int
    doctor_id: int
    doctor: str
    specialty: str
    start_at: str
    end_at: str
    time: str


class AvailabilityOut(BaseModel):
    date: date
    timezone: str
    slots: list[SlotOut]


class PatientIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    phone: str = Field(min_length=7, max_length=20)
    email: str | None = Field(default=None, max_length=254)
    date_of_birth: date | None = None


class AppointmentCreate(BaseModel):
    slot_id: int
    patient: PatientIn
    reason: str | None = Field(default=None, max_length=300)


class RescheduleIn(BaseModel):
    new_slot_id: int


class CancelIn(BaseModel):
    reason: str | None = Field(default=None, max_length=300)


class AppointmentOut(BaseModel):
    appointment_id: str
    status: str
    doctor: str
    doctor_id: int
    specialty: str
    date: str
    spoken_date: str
    time: str
    start_at: str
    reason: str | None
    patient_name: str | None = None


class SessionCreate(BaseModel):
    recording_consent: bool = Field(description="Consent to process the caller's voice (required).")
    transcript_consent: bool = Field(default=True, description="Consent to retain the conversation transcript.")


class SessionOut(BaseModel):
    session_id: str
    token: str
    expires_in: int
    clinic: dict[str, Any]
    transcript_retention_days: int


class TextMessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    speak: bool = True


class VoiceMessageOut(BaseModel):
    turn_id: str
    transcript: str
    reply: str
    interim: list[str]
    audio_base64: str | None
    audio_format: str | None
    handover: bool
    emergency: bool
    context: dict[str, Any]
