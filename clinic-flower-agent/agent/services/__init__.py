"""Provider factory. Add real adapters here (e.g. "practo", "flourish_api") without touching the agent."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ..config import Settings
from .base import ServiceError, TransientServiceError
from .mock_clinic import MockClinicProvider
from .mock_common import MockCommonProvider, PreferenceStore
from .mock_flourish import MockFlourishProvider
from .util import Clock, FailureInjector


@dataclass
class Services:
    clinic: MockClinicProvider
    flourish: MockFlourishProvider
    common: MockCommonProvider
    clock: Clock


def build_services(settings: Settings, clock: Clock | None = None, failure_seed: int | None = None,
                   store: Any = None) -> Services:
    """store: an agent.storage.Store to keep bookings/orders/carts across restarts; None keeps them in memory."""
    clock = clock or Clock(settings.timezone)
    failures = FailureInjector(settings.mock_failure_rate, seed=failure_seed)

    if settings.clinic_provider != "mock":
        raise NotImplementedError(f"Clinic provider '{settings.clinic_provider}' is not implemented yet.")
    if settings.flourish_provider != "mock":
        raise NotImplementedError(f"Flourish provider '{settings.flourish_provider}' is not implemented yet.")

    return Services(
        clinic=MockClinicProvider(clock, failures, store),
        flourish=MockFlourishProvider(clock, failures, store),
        common=MockCommonProvider(clock, PreferenceStore(settings.state_dir), failures, store),
        clock=clock,
    )


__all__ = ["Services", "build_services", "ServiceError", "TransientServiceError", "Clock"]
