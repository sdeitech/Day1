"""Central, extensible Domain Registry. Core code finds domains here, never by import."""
from __future__ import annotations

import importlib

from app.domains.common.contracts import Action, DomainModule
from app.integrations.registry import get_adapter


class RegistryError(Exception):
    pass


class DomainRegistry:
    def __init__(self) -> None:
        self._domains: dict[str, DomainModule] = {}

    def register(self, module: DomainModule) -> None:
        d = module.descriptor
        if not d.supported_actions:
            raise RegistryError(f"{d.domain_id}: no supported actions")
        names = {f.name for f in d.fields}
        for f in d.fields:
            for a in f.required_for:
                if a not in d.supported_actions:
                    raise RegistryError(f"{d.domain_id}: field {f.name} required for unsupported action {a}")
        if not names:
            raise RegistryError(f"{d.domain_id}: no input fields")
        for key in d.provider_keys:
            get_adapter(key)  # raises if the adapter is not registered
        self._domains[d.domain_id] = module

    def unregister(self, domain_id: str) -> None:
        self._domains.pop(domain_id, None)

    def get(self, domain_id: str) -> DomainModule:
        return self._domains[domain_id]

    def has(self, domain_id: str | None) -> bool:
        return domain_id in self._domains

    def ids(self) -> list[str]:
        return list(self._domains)

    def all(self) -> list[DomainModule]:
        return list(self._domains.values())

    def field_names(self) -> list[str]:
        return sorted({f.name for m in self._domains.values() for f in m.descriptor.fields})

    def summary_for_llm(self) -> str:
        """Static text describing domains, actions and fields (cache-friendly)."""
        lines = []
        for m in self._domains.values():
            d = m.descriptor
            lines.append(f"- domain_id: {d.domain_id} ({d.display_name}): {d.description}")
            lines.append(f"  actions: {', '.join(a.value for a in d.supported_actions)}")
            for f in d.fields:
                req = " (required to book)" if Action.CREATE_BOOKING in f.required_for else ""
                lines.append(f"  field {f.name}: {f.description}{req}")
        return "\n".join(lines)


registry = DomainRegistry()


def load_domains(domain_ids: list[str]) -> DomainRegistry:
    for domain_id in domain_ids:
        if registry.has(domain_id):
            continue
        module = importlib.import_module(f"app.domains.{domain_id}")
        module.register(registry)
    return registry
