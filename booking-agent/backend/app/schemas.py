"""Pydantic request/response schemas with strict validation."""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


# --------------------------------------------------------------------------- auth
AiMode = Literal["claude", "groq", "offline"]


class LoginRequest(BaseModel):
    display_name: str = Field(min_length=2, max_length=80)

    @field_validator("display_name")
    @classmethod
    def _clean(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("display_name must not be blank")
        if any(ch in v for ch in "<>{}"):
            raise ValueError("display_name contains invalid characters")
        return v


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    display_name: str


class LoginResponse(BaseModel):
    token: str
    user: UserOut
    ai_mode: AiMode


# --------------------------------------------------------------------------- chat
class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    conversation_id: Optional[int] = None

    @field_validator("message")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("message must not be blank")
        return v


class ConfirmationCard(BaseModel):
    """Card rendered in the UI. The user must click Confirm to proceed."""

    booking_id: int
    reference: str
    domain: Literal["flower", "doctor"]
    title: str
    lines: list[str]
    total_amount: Decimal
    currency: str
    confirmation_hash: str
    expires_at: datetime
    provider_name: str
    requires_explicit_click: bool = True


class ChatOption(BaseModel):
    label: str
    value: str
    kind: Literal["slot", "command"] = "slot"


class MessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    role: str
    content: str
    meta: dict[str, Any] = {}
    created_at: datetime


class ChatResponse(BaseModel):
    conversation_id: int
    reply: str
    ai_mode: AiMode
    fallback_notice: Optional[str] = None
    intent: Optional[str] = None
    domain: Optional[str] = None
    missing_slots: list[str] = []
    options: list[ChatOption] = []
    confirmation_card: Optional[ConfirmationCard] = None
    bookings: list["BookingOut"] = []


# --------------------------------------------------------------------------- bookings
class BookingItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    sku: str
    description: str
    quantity: int
    unit_price: Decimal
    line_total: Decimal


class BookingEventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    event_type: str
    payload: dict[str, Any]
    created_at: datetime


class BookingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    reference: str
    domain: str
    status: str
    details: dict[str, Any]
    total_amount: Decimal
    currency: str
    provider_name: Optional[str] = None
    provider_ref: Optional[str] = None
    needs_attention_reason: Optional[str] = None
    confirmation_hash: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    items: list[BookingItemOut] = []


class BookingDetailOut(BookingOut):
    events: list[BookingEventOut] = []


class CreateFlowerBookingRequest(BaseModel):
    sku: str = Field(min_length=1, max_length=64)
    quantity: int = Field(ge=1, le=500)
    recipient_name: str = Field(min_length=1, max_length=120)
    delivery_address: str = Field(min_length=5, max_length=400)
    delivery_date: date
    city: str = Field(default="Bengaluru", max_length=64)
    note: Optional[str] = Field(default=None, max_length=300)
    conversation_id: Optional[int] = None


class CreateDoctorBookingRequest(BaseModel):
    doctor_code: str = Field(min_length=1, max_length=64)
    appointment_date: date
    slot_time: str = Field(pattern=r"^\d{2}:\d{2}$")
    patient_name: str = Field(min_length=1, max_length=120)
    reason: Optional[str] = Field(default=None, max_length=300)
    conversation_id: Optional[int] = None


class ConfirmBookingRequest(BaseModel):
    """Sent only by the Confirm button. The hash ties the click to the card."""

    confirmation_hash: str = Field(min_length=64, max_length=64, pattern=r"^[0-9a-f]{64}$")


class ChangeAddressRequest(BaseModel):
    delivery_address: str = Field(min_length=5, max_length=400)


class RescheduleRequest(BaseModel):
    appointment_date: date
    slot_time: str = Field(pattern=r"^\d{2}:\d{2}$")


class CancelRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=255)


# --------------------------------------------------------------------------- catalogue
class FlowerProductOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    sku: str
    flower_type: str
    display_name: str
    unit_price: Decimal
    currency: str
    provider_name: str
    stock: int


class DoctorOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    code: str
    full_name: str
    specialization: str
    city: str
    clinic: str
    consultation_fee: Decimal
    currency: str
    slot_times: list[str]
    provider_name: str


# --------------------------------------------------------------------------- test tools
FaultScenario = Literal[
    "none",
    "timeout_before_commit",
    "timeout_after_commit",
    "price_change",
    "verify_failure",
    "cancel_failure",
    "reschedule_failure",
]


class FaultSettingRequest(BaseModel):
    scenario: FaultScenario
    domain: Optional[Literal["flower", "doctor"]] = None
    one_shot: bool = True


class FaultSettingOut(BaseModel):
    scenario: str
    domain: Optional[str] = None
    one_shot: bool


class ReconcileResultOut(BaseModel):
    checked: int
    resolved: int
    still_pending: int
    details: list[dict[str, Any]] = []


class ErrorOut(BaseModel):
    error: str
    code: str
    detail: Optional[str] = None
    data: Optional[dict[str, Any]] = None


class HealthOut(BaseModel):
    status: str
    database: str
    ai_mode: str
    version: str
    test_system: bool = True


ChatResponse.model_rebuild()
