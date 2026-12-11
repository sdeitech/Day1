"""Domain registry: each domain plugs into the generic core Agent.

Adding a domain requires only a new module here plus one line below —
no change to `core/agent.py`, `core/tool_registry.py`, `core/policy.py`,
or `core/context.py`. `food.py` was added after the original three to
demonstrate exactly that.
"""

from __future__ import annotations

from .base import DomainConfig
from .clinic import CLINIC_DOMAIN
from .florist import FLORIST_DOMAIN
from .food import FOOD_DOMAIN
from .hotel import HOTEL_DOMAIN

DOMAINS: dict[str, DomainConfig] = {
    CLINIC_DOMAIN.key: CLINIC_DOMAIN,
    HOTEL_DOMAIN.key: HOTEL_DOMAIN,
    FLORIST_DOMAIN.key: FLORIST_DOMAIN,
    FOOD_DOMAIN.key: FOOD_DOMAIN,
}


def get_domain(key: str) -> DomainConfig:
    try:
        return DOMAINS[key]
    except KeyError as exc:
        available = ", ".join(sorted(DOMAINS))
        raise ValueError(f"Unknown domain {key!r}. Available domains: {available}") from exc
