"""Runs a registered tool by name against its business's local service or HTTP API."""
from __future__ import annotations

import logging

from app.services.http_adapter import HttpAdapter
from app.services.registry import BusinessRegistry

log = logging.getLogger(__name__)

_TRUE = {"true", "yes", "y", "1"}


def _coerce(value, ptype: str):
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    try:
        if ptype == "integer":
            return int(float(value))
        if ptype == "number":
            return float(value)
        if ptype == "boolean":
            return value if isinstance(value, bool) else str(value).strip().lower() in _TRUE
    except (TypeError, ValueError):
        return value  # let the service produce a readable validation error
    return value.strip() if isinstance(value, str) else value


class ToolDispatcher:
    def __init__(self, registry: BusinessRegistry, local_services: dict[str, object], http: HttpAdapter):
        self.registry = registry
        self.local_services = local_services
        self.http = http

    def execute(self, tool_name: str, args: dict | None) -> dict:
        found = self.registry.find_tool(tool_name)
        if not found:
            return {"ok": False, "error": f"Unknown tool '{tool_name}'."}
        business, tool = found
        params = tool["parameters"]
        clean = {}
        for key, value in (args or {}).items():
            if key in params:
                coerced = _coerce(value, params[key]["type"])
                if coerced is not None:
                    clean[key] = coerced
        try:
            if business["adapter"] == "local":
                service = self.local_services.get(business["local_service"])
                method = getattr(service, tool["action"], None)
                if not callable(method):
                    return {"ok": False, "error": f"Action '{tool['action']}' is not available."}
                return method(**clean)
            return self.http.call(business, tool, clean)
        except Exception as exc:  # never let a tool failure crash the chat turn
            log.exception("Tool %s failed", tool_name)
            return {"ok": False, "error": f"Tool '{tool_name}' failed: {exc}"}
