"""Local web UI for the extraction agent.

    .venv/bin/python server.py            # http://127.0.0.1:8000
    .venv/bin/python server.py --port 9000

Listens on 127.0.0.1 only: patient text and your API keys never leave this machine
except in the call to the model backend you pick.
"""
from __future__ import annotations

import argparse
import json
import os
import traceback
import urllib.request
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from extractor import run  # also loads .env
from extractor.config import PROJECT_ROOT
from extractor.llm import (OLLAMA_MODEL, OLLAMA_URL, BackendUnavailableError, ClaudeExtractor, GroqExtractor,
                           OllamaExtractor, GROQ_MODEL, DEFAULT_MODEL)

STATIC = PROJECT_ROOT / "static"
SAMPLES = PROJECT_ROOT / "samples"
MAX_BODY = 1_000_000


def _ollama_up() -> bool:
    try:
        with urllib.request.urlopen(f"{OLLAMA_URL}/api/tags", timeout=1) as r:
            return r.status == 200
    except OSError:
        return False


def backends() -> list[dict]:
    return [
        {"id": "groq", "label": f"Groq · {GROQ_MODEL}", "available": bool(os.environ.get("GROQ_API_KEY")),
         "note": "fast; text is sent to Groq" if os.environ.get("GROQ_API_KEY") else "GROQ_API_KEY not set"},
        {"id": "ollama", "label": f"Ollama · {OLLAMA_MODEL} (local)", "available": _ollama_up(),
         "note": "offline, ~10 min/sample on CPU" if _ollama_up() else "Ollama not running"},
        {"id": "claude", "label": f"Claude · {DEFAULT_MODEL}", "available": bool(os.environ.get("ANTHROPIC_API_KEY")),
         "note": "most accurate" if os.environ.get("ANTHROPIC_API_KEY") else "ANTHROPIC_API_KEY not set"},
    ]


def make_extractor(backend: str):
    if backend == "groq":
        return GroqExtractor()
    if backend == "ollama":
        return OllamaExtractor()
    if backend == "claude":
        return ClaudeExtractor()
    raise BackendUnavailableError(f"unknown backend '{backend}'")


class Handler(BaseHTTPRequestHandler):
    server_version = "ClinicalExtractor/1.0"

    def log_message(self, fmt, *args):  # keep the console quiet; never log request bodies
        pass

    def _send(self, status: int, body: bytes, ctype: str):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, obj) -> None:
        self._send(status, json.dumps(obj, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def _host_ok(self) -> bool:
        """Reject requests whose Host is not this machine (DNS-rebinding protection)."""
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
        if host in ("127.0.0.1", "localhost", "::1"):
            return True
        self._json(403, {"error": "forbidden host"})
        return False

    def do_GET(self):
        if not self._host_ok():
            return
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            return self._send(200, (STATIC / "index.html").read_bytes(), "text/html; charset=utf-8")
        if path == "/api/backends":
            return self._json(200, backends())
        if path == "/api/samples":
            return self._json(200, [{"name": p.stem, "text": p.read_text(encoding="utf-8")}
                                    for p in sorted(SAMPLES.glob("*.txt"))])
        self._json(404, {"error": "not found"})

    def do_POST(self):
        if not self._host_ok():
            return
        if self.path != "/api/extract":
            return self._json(404, {"error": "not found"})
        # Only accept same-origin JSON from the page itself (blocks other websites posting here).
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            return self._json(415, {"error": "expected application/json"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self._json(413, {"error": "request body missing or too large"})
        try:
            req = json.loads(self.rfile.read(length))
            text, backend = req.get("text"), req.get("backend", "groq")
            if not isinstance(text, str):
                return self._json(400, {"error": "'text' must be a string"})
        except (json.JSONDecodeError, AttributeError):
            return self._json(400, {"error": "invalid JSON"})

        try:
            result = run(make_extractor(backend), text=text)
        except BackendUnavailableError as e:
            return self._json(502, {"error": str(e)})
        except Exception as e:  # surface unexpected errors to the page instead of hanging
            traceback.print_exc()
            return self._json(500, {"error": f"{type(e).__name__}: {e}"})
        self._json(200, result)


def main():
    ap = argparse.ArgumentParser(description="Local web UI for the clinical extraction agent")
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args()
    httpd = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Clinical extractor UI: http://127.0.0.1:{args.port}  (Ctrl+C to stop)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
