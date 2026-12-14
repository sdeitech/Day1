"""Finds every domain automatically.

Any module in this folder that defines a module-level `DOMAIN = Domain(...)`
shows up in the app. To add a new business, just add a new file here.
"""
import importlib
import pkgutil

from domains.base import Domain


def load_domains() -> dict[str, Domain]:
    found: dict[str, Domain] = {}
    for module_info in pkgutil.iter_modules(__path__):
        if module_info.name == "base":
            continue
        module = importlib.import_module(f"{__name__}.{module_info.name}")
        domain = getattr(module, "DOMAIN", None)
        if isinstance(domain, Domain):
            found[domain.key] = domain
    return found
