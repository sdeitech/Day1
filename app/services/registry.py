"""Dynamic business & tool registry backed by `businesses.json`."""
from __future__ import annotations

import copy
import json
import os
import re
import threading
from pathlib import Path

PARAM_TYPES = {"string", "integer", "number", "boolean"}
HTTP_METHODS = {"GET", "POST", "PUT", "PATCH", "DELETE"}
_ID_RE = re.compile(r"^[a-z][a-z0-9_]{1,39}$")
_TOOL_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
_PREFIX_RE = re.compile(r"^[A-Z]{2,6}$")


class RegistryError(ValueError):
    """Raised when a business configuration is invalid."""


class BusinessRegistry:
    def __init__(self, config_path: str | Path, local_services: set[str]):
        self.path = Path(config_path)
        self.local_services = set(local_services)
        self._lock = threading.RLock()
        self._businesses: dict[str, dict] = {}
        self._tools: dict[str, tuple[dict, dict]] = {}
        self.load()

    # -------------------------------------------------------------- persistence
    def load(self) -> None:
        with self._lock:
            data = json.loads(self.path.read_text(encoding="utf-8")) if self.path.exists() else {}
            items = data.get("businesses", []) if isinstance(data, dict) else data
            self._businesses = {}
            for raw in items:
                biz = self.validate(raw)
                self._check_tool_conflicts(biz)
                self._businesses[biz["id"]] = biz
                self._reindex()

    def save(self) -> None:
        with self._lock:
            payload = {"businesses": list(self._businesses.values())}
            tmp = self.path.with_suffix(self.path.suffix + ".tmp")
            tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            os.replace(tmp, self.path)

    # --------------------------------------------------------------- validation
    def validate(self, raw: object) -> dict:
        if not isinstance(raw, dict):
            raise RegistryError("A business configuration must be a JSON object.")
        biz_id = str(raw.get("id") or "").strip().lower()
        name = str(raw.get("name") or "").strip()
        if not _ID_RE.match(biz_id):
            raise RegistryError("'id' is required: 2-40 chars, lowercase letters, digits or underscores.")
        if not name:
            raise RegistryError("'name' is required.")
        adapter = str(raw.get("adapter") or "local").strip().lower()
        if adapter not in {"local", "http"}:
            raise RegistryError("'adapter' must be 'local' or 'http'.")

        biz = {
            "id": biz_id,
            "name": name,
            "description": str(raw.get("description") or "").strip(),
            "adapter": adapter,
            "ref_prefix": str(raw.get("ref_prefix") or "").strip().upper() or None,
            "keywords": sorted({str(k).strip().lower() for k in raw.get("keywords") or [] if str(k).strip()}),
        }
        if biz["ref_prefix"] and not _PREFIX_RE.match(biz["ref_prefix"]):
            raise RegistryError("'ref_prefix' must be 2-6 uppercase letters.")
        if adapter == "local":
            service = str(raw.get("local_service") or "").strip()
            if service not in self.local_services:
                raise RegistryError(f"'local_service' must be one of: {', '.join(sorted(self.local_services))}.")
            biz["local_service"] = service
        else:
            base_url = str(raw.get("base_url") or "").strip().rstrip("/")
            if not base_url.startswith(("http://", "https://")):
                raise RegistryError("'base_url' (http:// or https://) is required for the http adapter.")
            biz["base_url"] = base_url
            biz["auth_header_env"] = str(raw.get("auth_header_env") or "").strip() or None

        tools = raw.get("tools") or []
        if not isinstance(tools, list) or not tools:
            raise RegistryError("'tools' must be a non-empty list.")
        biz["tools"] = [self._validate_tool(t, adapter) for t in tools]
        names = [t["name"] for t in biz["tools"]]
        if len(names) != len(set(names)):
            raise RegistryError("Tool names must be unique within a business.")
        return biz

    @staticmethod
    def _validate_tool(raw: object, adapter: str) -> dict:
        if not isinstance(raw, dict):
            raise RegistryError("Each tool must be a JSON object.")
        name = str(raw.get("name") or "").strip()
        if not _TOOL_RE.match(name):
            raise RegistryError(f"Invalid tool name '{name}': letters, digits and underscores only.")
        tool: dict = {"name": name, "description": str(raw.get("description") or "").strip() or name}
        if adapter == "local":
            tool["action"] = str(raw.get("action") or name).strip()
        else:
            method = str(raw.get("http_method") or "GET").strip().upper()
            path = str(raw.get("http_path") or "").strip()
            if method not in HTTP_METHODS:
                raise RegistryError(f"Tool '{name}': http_method must be one of {sorted(HTTP_METHODS)}.")
            if not path.startswith("/"):
                raise RegistryError(f"Tool '{name}': http_path must start with '/'.")
            tool["http_method"], tool["http_path"] = method, path

        params = raw.get("parameters") or {}
        if not isinstance(params, dict):
            raise RegistryError(f"Tool '{name}': 'parameters' must be an object.")
        tool["parameters"] = {}
        for pname, spec in params.items():
            spec = spec if isinstance(spec, dict) else {"type": "string"}
            ptype = str(spec.get("type") or "string").lower()
            if ptype not in PARAM_TYPES:
                raise RegistryError(f"Tool '{name}', parameter '{pname}': type must be one of {sorted(PARAM_TYPES)}.")
            entry = {"type": ptype, "description": str(spec.get("description") or pname)}
            if spec.get("prompt"):
                entry["prompt"] = str(spec["prompt"])
            tool["parameters"][str(pname)] = entry
        required = [str(r) for r in raw.get("required") or []]
        unknown = [r for r in required if r not in tool["parameters"]]
        if unknown:
            raise RegistryError(f"Tool '{name}': required parameters not declared: {unknown}.")
        tool["required"] = required
        return tool

    def _check_tool_conflicts(self, biz: dict) -> None:
        for tool in biz["tools"]:
            owner = self._tools.get(tool["name"])
            if owner and owner[0]["id"] != biz["id"]:
                raise RegistryError(f"Tool name '{tool['name']}' is already used by business '{owner[0]['id']}'.")
        if biz["ref_prefix"]:
            for other in self._businesses.values():
                if other["id"] != biz["id"] and other["ref_prefix"] == biz["ref_prefix"]:
                    raise RegistryError(f"ref_prefix '{biz['ref_prefix']}' is already used by '{other['id']}'.")

    def _reindex(self) -> None:
        self._tools = {t["name"]: (b, t) for b in self._businesses.values() for t in b["tools"]}

    # ------------------------------------------------------------------- public
    def register(self, raw: object) -> dict:
        """Validate, add or replace a business, persist the file, and expose its tools immediately."""
        with self._lock:
            biz = self.validate(raw)
            self._check_tool_conflicts(biz)
            self._businesses[biz["id"]] = biz
            self._reindex()
            self.save()
            return copy.deepcopy(biz)

    def list(self) -> list[dict]:
        with self._lock:
            return copy.deepcopy(list(self._businesses.values()))

    def get(self, biz_id: str) -> dict | None:
        with self._lock:
            return self._businesses.get(biz_id)

    def find_tool(self, name: str) -> tuple[dict, dict] | None:
        with self._lock:
            return self._tools.get(name)

    def by_local_service(self, service: str) -> dict | None:
        with self._lock:
            return next((b for b in self._businesses.values() if b.get("local_service") == service), None)

    def ref_prefixes(self) -> dict[str, str]:
        with self._lock:
            return {b["ref_prefix"]: b["id"] for b in self._businesses.values() if b["ref_prefix"]}
