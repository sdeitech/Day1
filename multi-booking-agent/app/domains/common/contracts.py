"""Domain-neutral contracts shared by the core and every domain module.

Core code depends only on these types, never on a concrete domain.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, Field


class Action(StrEnum):
    SEARCH = "SEARCH"
    DISCOVER = "DISCOVER"
    CHECK_AVAILABILITY = "CHECK_AVAILABILITY"
    CREATE_BOOKING = "CREATE_BOOKING"
    UPDATE_BOOKING = "UPDATE_BOOKING"
    RESCHEDULE_BOOKING = "RESCHEDULE_BOOKING"
    CANCEL_BOOKING = "CANCEL_BOOKING"
    TRACK_BOOKING = "TRACK_BOOKING"
    GET_BOOKING_DETAILS = "GET_BOOKING_DETAILS"


DISCOVERY_ACTIONS = {Action.SEARCH, Action.DISCOVER, Action.CHECK_AVAILABILITY, Action.CREATE_BOOKING}
MANAGE_ACTIONS = {
    Action.UPDATE_BOOKING, Action.RESCHEDULE_BOOKING, Action.CANCEL_BOOKING,
    Action.TRACK_BOOKING, Action.GET_BOOKING_DETAILS,
}


class FieldSpec(BaseModel):
    name: str
    label: str
    description: str          # shown to the LLM
    prompt: str               # clarification question
    required_for: list[Action] = Field(default_factory=list)


class RequestContext(BaseModel):
    tenant_id: str
    user_id: str
    timezone: str
    now_utc: datetime


class NormalizeResult(BaseModel):
    inputs: dict[str, Any] = Field(default_factory=dict)
    missing: list[str] = Field(default_factory=list)
    errors: dict[str, str] = Field(default_factory=dict)


class Option(BaseModel):
    option_id: str
    provider_key: str
    provider_name: str
    title: str
    subtitle: str = ""
    price_minor: int | None = None
    currency: str | None = None
    starts_at_utc: str | None = None
    is_alternative: bool = False
    alternative_reason: str | None = None
    data: dict[str, Any] = Field(default_factory=dict)


class ProposedDetails(BaseModel):
    """Material booking details shown on a confirmation card."""
    provider_key: str
    title: str
    details: dict[str, Any]
    items: list[dict[str, Any]] = Field(default_factory=list)
    total_minor: int | None = None
    currency: str | None = None
    scheduled_start_utc: datetime | None = None
    timezone: str
    summary: list[tuple[str, str]]
    terms: str = ""


class RevalidateResult(BaseModel):
    status: Literal["OK", "UNAVAILABLE", "PRICE_CHANGED"]
    new_details: ProposedDetails | None = None


class ManagePlan(BaseModel):
    """What to do for an action on an existing booking."""
    kind: Literal["READ", "CONFIRM", "ASK", "OPTIONS", "REFUSE"]
    message: str = ""
    missing_field: str | None = None
    operation: Literal["UPDATE", "RESCHEDULE", "CANCEL"] | None = None
    proposed: ProposedDetails | None = None
    options: list[Option] = Field(default_factory=list)


class DomainDescriptor(BaseModel):
    domain_id: str
    display_name: str
    description: str
    sensitivity: Literal["STANDARD", "MEDICAL"] = "STANDARD"
    fields: list[FieldSpec]
    supported_actions: list[Action]
    payment_policy: Literal["NONE", "AUTHORIZE_THEN_CAPTURE"] = "NONE"
    offline_keywords: list[str]
    provider_keys: list[str]
    verification: Literal["provider_lookup"] = "provider_lookup"

    def field(self, name: str) -> FieldSpec | None:
        return next((f for f in self.fields if f.name == name), None)


class DomainModule(ABC):
    """Interface every domain implements. Shared booking logic lives in app.booking, not here."""

    descriptor: DomainDescriptor

    @abstractmethod
    def normalize(self, action: Action, raw_fields: dict[str, str], ctx: RequestContext) -> NormalizeResult: ...

    @abstractmethod
    async def search(self, inputs: dict[str, Any], ctx: RequestContext) -> list[Option]: ...

    @abstractmethod
    async def alternatives(self, inputs: dict[str, Any], ctx: RequestContext) -> list[Option]: ...

    @abstractmethod
    async def propose(self, option: Option, inputs: dict[str, Any], ctx: RequestContext) -> ProposedDetails: ...

    @abstractmethod
    async def revalidate(self, proposed: ProposedDetails, ctx: RequestContext) -> RevalidateResult: ...

    @abstractmethod
    def material_fields(self, details: dict[str, Any]) -> dict[str, Any]: ...

    @abstractmethod
    def matches_provider_record(self, details: dict[str, Any], record_details: dict[str, Any]) -> bool: ...

    @abstractmethod
    async def plan_manage(
        self, action: Action, booking: dict[str, Any], raw_fields: dict[str, str], ctx: RequestContext
    ) -> ManagePlan: ...

    @abstractmethod
    async def propose_from_option(self, booking: dict[str, Any], option: Option, ctx: RequestContext) -> ProposedDetails:
        """For manage flows that show options (for example a new slot)."""

    @abstractmethod
    def offline_extract(self, text: str, ctx: RequestContext) -> dict[str, str]:
        """Keyword extraction used only in OFFLINE mode (no LLM)."""
