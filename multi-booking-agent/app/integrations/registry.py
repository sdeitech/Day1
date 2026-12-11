"""Provider adapter registry."""
from __future__ import annotations

from app.integrations.contracts import ProviderAdapter

_adapters: dict[str, ProviderAdapter] = {}


def register_adapter(adapter: ProviderAdapter) -> None:
    _adapters[adapter.provider_key] = adapter


def get_adapter(provider_key: str) -> ProviderAdapter:
    try:
        return _adapters[provider_key]
    except KeyError as exc:
        raise KeyError(f"Unknown provider adapter: {provider_key}") from exc


def all_adapters() -> list[ProviderAdapter]:
    return list(_adapters.values())


def any_mock_loaded() -> bool:
    return any(a.is_mock for a in _adapters.values())
