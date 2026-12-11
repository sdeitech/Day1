"""Provider-neutral adapter contract. Domain logic never imports a vendor client."""
from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Literal

from pydantic import BaseModel


class ProviderError(Exception):
    """Definite provider failure (request did not take effect)."""

    def __init__(self, code: str, message: str = ""):
        super().__init__(message or code)
        self.code = code


class ProviderTimeout(Exception):
    """The request may or may not have reached the provider. Never retry blindly."""

    def __init__(self, message: str = "provider timeout"):
        super().__init__(message)


class AdapterCapabilities(BaseModel):
    supported: set[str]
    idempotency_key_supported: bool
    lookup_by_client_reference: bool


class ProviderBookingResult(BaseModel):
    # Never "CONFIRMED": confirmation comes only from verification.
    outcome: Literal["ACCEPTED", "PENDING", "REJECTED"]
    provider_reference: str | None = None
    rejection_code: str | None = None


class ProviderRecord(BaseModel):
    provider_reference: str
    client_reference: str
    status: str
    details: dict[str, Any]


class ProviderAdapter(ABC):
    provider_key: str
    display_name: str
    domain: str
    is_mock: bool

    @abstractmethod
    def capabilities(self) -> AdapterCapabilities: ...

    @abstractmethod
    async def create_booking(self, details: dict[str, Any], idempotency_key: str, client_reference: str) -> ProviderBookingResult: ...

    @abstractmethod
    async def get_booking(self, provider_reference: str) -> ProviderRecord | None: ...

    @abstractmethod
    async def find_by_client_reference(self, client_reference: str) -> ProviderRecord | None: ...

    @abstractmethod
    async def change_booking(
        self, provider_reference: str, operation: Literal["UPDATE", "RESCHEDULE", "CANCEL"],
        new_details: dict[str, Any], idempotency_key: str,
    ) -> ProviderBookingResult: ...

    @abstractmethod
    async def change_applied(self, provider_reference: str, idempotency_key: str) -> bool: ...
