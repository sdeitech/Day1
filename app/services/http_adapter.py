"""Generic HTTP adapter: dispatches tools of `"adapter": "http"` businesses with httpx."""
from __future__ import annotations

import os
import re
from urllib.parse import quote

import httpx

_PATH_PARAM = re.compile(r"\{(\w+)\}")


class HttpAdapter:
    def __init__(self, transport: httpx.BaseTransport | None = None, timeout: float = 15.0):
        self.transport = transport
        self.timeout = timeout

    def call(self, business: dict, tool: dict, args: dict) -> dict:
        args = {k: v for k, v in args.items() if v is not None}
        method = tool["http_method"]

        missing_path = [p for p in _PATH_PARAM.findall(tool["http_path"]) if p not in args]
        if missing_path:
            return {"ok": False, "error": f"Missing path parameter(s): {', '.join(missing_path)}.",
                    "field": missing_path[0]}
        path = _PATH_PARAM.sub(lambda m: quote(str(args.pop(m.group(1))), safe=""), tool["http_path"])
        url = business["base_url"].rstrip("/") + path

        headers = {"Accept": "application/json"}
        env_name = business.get("auth_header_env")
        if env_name and os.getenv(env_name):
            headers["Authorization"] = f"Bearer {os.getenv(env_name)}"

        request_kwargs: dict = {"headers": headers}
        if method == "GET":
            request_kwargs["params"] = args
        elif args:
            request_kwargs["json"] = args

        try:
            with httpx.Client(transport=self.transport, timeout=self.timeout) as client:
                response = client.request(method, url, **request_kwargs)
        except httpx.HTTPError as exc:
            return {"ok": False, "error": f"Could not reach {business['name']}: {exc.__class__.__name__}: {exc}"}

        try:
            body = response.json()
        except ValueError:
            body = response.text

        if response.status_code >= 400:
            detail = body.get("error") or body.get("detail") if isinstance(body, dict) else body
            return {"ok": False, "status_code": response.status_code,
                    "error": f"{business['name']} returned HTTP {response.status_code}: {detail or response.reason_phrase}"}
        if isinstance(body, dict):
            return {"ok": True, **body} if "ok" not in body else body
        return {"ok": True, "data": body}
