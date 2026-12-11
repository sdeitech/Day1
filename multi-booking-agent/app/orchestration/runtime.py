"""Process-wide runtime dependencies for graph nodes (kept out of checkpointed state)."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.booking.engine import BookingEngine
from app.config import Settings
from app.core.domain_registry import DomainRegistry
from app.core.offline_parser import OfflineIntentParser


@dataclass
class Runtime:
    settings: Settings
    registry: DomainRegistry
    engine: BookingEngine
    offline: OfflineIntentParser
    claude: Any | None  # ClaudeIntentParser when an API key is configured
    graph: Any | None = None


_runtime: Runtime | None = None


def set_runtime(rt: Runtime) -> None:
    global _runtime
    _runtime = rt


def rt() -> Runtime:
    if _runtime is None:
        raise RuntimeError("runtime not initialised")
    return _runtime
