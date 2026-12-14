"""
Web UI for the Study Planner agent.

Uses only Python's built-in web server (no Flask/Streamlit to install).
  GET  /            -> the chat page (ui/index.html)
  GET  /api/tasks   -> current tasks from tasks.json
  POST /api/chat    -> {"message": "..."}  ->  {"events": [...], "tasks": [...]}

Run:  python web.py     then open  http://127.0.0.1:8000
"""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from agent import MODEL, chat, friendly_error
from tools import _load

PAGE = Path(__file__).parent / "ui" / "index.html"
PORT = 8000


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, data: dict, code: int = 200) -> None:
        self._send(code, json.dumps(data).encode(), "application/json")

    def do_GET(self) -> None:
        if self.path == "/":
            self._send(200, PAGE.read_bytes(), "text/html; charset=utf-8")
        elif self.path == "/api/tasks":
            self._json({"tasks": _load(), "model": MODEL})
        else:
            self._send(404, b"Not found", "text/plain")

    def do_POST(self) -> None:
        if self.path != "/api/chat":
            return self._send(404, b"Not found", "text/plain")
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        message = str(body.get("message", "")).strip()
        if not message:
            return self._json({"error": "Type a message first."}, 400)
        try:
            events = chat(message, body.get("thread_id", "web-user"))
            self._json({"events": events, "tasks": _load()})
        except Exception as e:
            self._json({"error": friendly_error(e), "tasks": _load()}, 500)

    def log_message(self, fmt: str, *args) -> None:  # keep the terminal quiet
        pass


if __name__ == "__main__":
    print(f"Study Planner UI running with {MODEL}")
    print(f"Open http://127.0.0.1:{PORT} in your browser  (Ctrl+C to stop)")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
