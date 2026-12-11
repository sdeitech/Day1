"""Florist domain module. Registered through config (ENABLED_DOMAINS), not imported by core."""
from app.integrations.registry import register_adapter


def register(registry) -> None:
    from app.domains.florist.service import FloristDomain
    from app.integrations.providers.mock.florist import florist_a, florist_b

    register_adapter(florist_a)
    register_adapter(florist_b)
    registry.register(FloristDomain([florist_a, florist_b]))
