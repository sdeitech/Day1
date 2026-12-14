"""Provider adapter contracts and errors.

Everything under ``app.providers`` is a MOCK / TEST PROVIDER. It is deliberately
isolated behind this interface so a real integration could replace it without
touching the booking service.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any


class ProviderError(Exception):
    """Base class for all provider failures."""

    code = "provider_error"


class ProviderTimeout(ProviderError):
    """The provider did not answer in time; the outcome is UNKNOWN.

    Callers must reconcile rather than blindly retry, because the provider may
    have committed the booking before the connection dropped.
    """

    code = "provider_timeout"

    def __init__(self, message: str = "Provider timed out", committed_hint: bool = False) -> None:
        super().__init__(message)
        self.committed_hint = committed_hint


class ProviderVerificationError(ProviderError):
    """The read-back check could not prove the booking exists at the provider."""

    code = "provider_verification_failed"


class ProviderOperationError(ProviderError):
    """The provider explicitly rejected an operation (cancel/reschedule/...)."""

    code = "provider_operation_failed"


@dataclass
class ProviderRecordDTO:
    external_ref: str
    status: str
    amount: Decimal
    currency: str
    payload: dict[str, Any] = field(default_factory=dict)
    provider_name: str = "TEST PROVIDER"


@dataclass
class Quote:
    sku: str
    description: str
    unit_price: Decimal
    quantity: int
    currency: str
    provider_name: str

    @property
    def total(self) -> Decimal:
        return (self.unit_price * self.quantity).quantize(Decimal("0.01"))
