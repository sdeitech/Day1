"""Fault injection so outages and latency of the "external" provider APIs can
be simulated (env driven for demos, programmatic for tests)."""
from __future__ import annotations

import random
import threading
import time

from utils.env import env_float, env_int
from utils.errors import ProviderUnavailableError


class FaultInjector:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._forced_failures = 0
        self.rng = random.Random()

    def fail_next(self, count: int = 1) -> None:
        """Force the next ``count`` provider calls to fail (used by tests)."""
        with self._lock:
            self._forced_failures = count

    def reset(self) -> None:
        with self._lock:
            self._forced_failures = 0

    def check(self, operation: str) -> None:
        latency_ms = env_int("MOCK_API_LATENCY_MS", 0, minimum=0)
        if latency_ms:
            time.sleep(latency_ms / 1000)
        with self._lock:
            if self._forced_failures > 0:
                self._forced_failures -= 1
                raise ProviderUnavailableError(
                    f"Provider API unavailable during '{operation}' (simulated outage)")
        rate = env_float("MOCK_API_FAILURE_RATE", 0.0)
        if rate > 0 and self.rng.random() < rate:
            raise ProviderUnavailableError(
                f"Provider API timed out during '{operation}' (simulated)")


faults = FaultInjector()
