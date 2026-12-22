"""Pydantic models that validate every tool input before execution.

The JSON schemas sent to Claude describe shape; these models enforce the
business-level constraints (lengths, formats, ranges) server-side, so invalid
input is never passed to a provider API.
"""
from __future__ import annotations

import re
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

_PHONE_ALLOWED = re.compile(r"^\+?[\d\s().-]+$")
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$")
_NAME = re.compile(r"^[^\d@<>{}\[\]\\/]+$")


class StrictInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def _validate_phone(v: str) -> str:
    digits = re.sub(r"\D", "", v)
    if not _PHONE_ALLOWED.match(v) or not 7 <= len(digits) <= 15:
        raise ValueError("must be a valid phone number with 7-15 digits, e.g. +91 98765 43210")
    return v


def _validate_email(v: str | None) -> str | None:
    if v in (None, ""):
        return None
    if not _EMAIL.match(v):
        raise ValueError("must be a valid email address, e.g. name@example.com")
    return v.lower()


def _validate_name(v: str) -> str:
    if not _NAME.match(v) or len(v.split()) < 1:
        raise ValueError("must be a person's name (letters, spaces, . ' -)")
    return " ".join(v.split())


class UpdateTaskStateInput(StrictInput):
    intent: Literal["clinic_appointment", "florist_order", "class_booking", "unknown"]
    collected_fields: list[str] = Field(max_length=20)
    missing_fields: list[str] = Field(max_length=20)
    next_step: str = Field(max_length=300)


class SearchClinicsInput(StrictInput):
    specialty: str | None = Field(default=None, max_length=80)
    city: str | None = Field(default=None, max_length=80)


class DoctorAvailabilityInput(StrictInput):
    doctor_id: int = Field(gt=0)
    date: date


class PrepareAppointmentInput(StrictInput):
    doctor_id: int = Field(gt=0)
    start_time: datetime
    patient_name: str = Field(min_length=2, max_length=120)
    patient_phone: str = Field(min_length=7, max_length=25)
    patient_email: str | None = Field(default=None, max_length=120)
    reason: str = Field(min_length=3, max_length=300)

    @field_validator("patient_name")
    @classmethod
    def _check_name(cls, v: str) -> str:
        return _validate_name(v)

    @field_validator("patient_phone")
    @classmethod
    def _check_phone(cls, v: str) -> str:
        return _validate_phone(v)

    @field_validator("patient_email")
    @classmethod
    def _check_email(cls, v: str | None) -> str | None:
        return _validate_email(v)


class SearchCatalogInput(StrictInput):
    kind: Literal["product", "class"]
    query: str | None = Field(default=None, max_length=100)


class ClassSessionsInput(StrictInput):
    class_id: int = Field(gt=0)


class OrderItemInput(StrictInput):
    product_id: int = Field(gt=0)
    quantity: int = Field(ge=1, le=20)


class PrepareFloristOrderInput(StrictInput):
    items: list[OrderItemInput] = Field(min_length=1, max_length=10)
    fulfillment: Literal["delivery", "pickup"]
    fulfillment_date: date
    delivery_address: str | None = Field(default=None, max_length=250)
    customer_name: str = Field(min_length=2, max_length=120)
    customer_phone: str = Field(min_length=7, max_length=25)
    customer_email: str | None = Field(default=None, max_length=120)
    card_message: str | None = Field(default=None, max_length=250)

    @field_validator("customer_name")
    @classmethod
    def _check_name(cls, v: str) -> str:
        return _validate_name(v)

    @field_validator("customer_phone")
    @classmethod
    def _check_phone(cls, v: str) -> str:
        return _validate_phone(v)

    @field_validator("customer_email")
    @classmethod
    def _check_email(cls, v: str | None) -> str | None:
        return _validate_email(v)

    @model_validator(mode="after")
    def _address_for_delivery(self):
        if self.fulfillment == "delivery" and not (self.delivery_address or "").strip():
            raise ValueError("delivery_address is required when fulfillment is 'delivery'")
        if self.delivery_address is not None and 0 < len(self.delivery_address) < 10:
            raise ValueError("delivery_address looks incomplete; include street, area and city")
        return self


class PrepareClassBookingInput(StrictInput):
    session_id: int = Field(gt=0)
    seats: int = Field(ge=1, le=6)
    customer_name: str = Field(min_length=2, max_length=120)
    customer_phone: str = Field(min_length=7, max_length=25)
    customer_email: str | None = Field(default=None, max_length=120)

    @field_validator("customer_name")
    @classmethod
    def _check_name(cls, v: str) -> str:
        return _validate_name(v)

    @field_validator("customer_phone")
    @classmethod
    def _check_phone(cls, v: str) -> str:
        return _validate_phone(v)

    @field_validator("customer_email")
    @classmethod
    def _check_email(cls, v: str | None) -> str | None:
        return _validate_email(v)


class TokenInput(StrictInput):
    confirmation_token: str = Field(min_length=4, max_length=64)


class BookingStatusInput(StrictInput):
    reference: str = Field(pattern=r"^(?i:(APT|FLR|CLS)-[A-Z0-9]{6})$")
