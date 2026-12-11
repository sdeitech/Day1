"""Local web UI for the clinic agent: chat, a live agent-activity panel, approval cards.

Python standard library only (http.server); no extra dependencies.

How a turn works:
  POST /api/message runs agent.respond() on a worker thread and waits for the next
  "stop event": either the final reply, or a confirmation request raised by a tool.
  The confirm callback blocks the worker until the browser answers via POST /api/confirm,
  so the human-in-the-loop gate is the same one the CLI uses. Each response also carries
  the activity trace (model steps, tool calls, results) recorded since the last response.

Security: binds to 127.0.0.1 by default and has no login, so do not expose it publicly.
It rejects foreign Host headers (DNS rebinding) and non-JSON POSTs (cross-site requests),
caps body size, and sends a strict Content-Security-Policy. Every browser session gets
its own agent and database connection. Sessions expire after an hour of inactivity.
"""

from __future__ import annotations

import json
import logging
import queue
import secrets
import sqlite3
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable

from .agent import AgentConfigError, ClinicAgent, EventFn
from .config import Settings
from .tools import ConfirmFn

log = logging.getLogger(__name__)

MAX_BODY_BYTES = 16_384
MAX_SESSIONS = 50
IDLE_TIMEOUT_S = 3600
WAIT_SLICE_S = 25          # one HTTP request waits at most this long; the page then calls /api/wait
CONFIRM_TIMEOUT_S = 600    # an unanswered confirmation counts as "no"
UI_FILE = Path(__file__).with_name("web_ui.html")

GREETING = "Hello! I can help you book, reschedule or cancel an appointment. How can I help today?"

# factory(confirm, on_event) -> (agent, its own DB connection)
AgentFactory = Callable[[ConfirmFn, EventFn], tuple[ClinicAgent, sqlite3.Connection]]


class ApiError(Exception):
    def __init__(self, status: HTTPStatus, message: str) -> None:
        super().__init__(message)
        self.status = status


class WebSession:
    """One browser conversation: an agent, its worker thread, and the confirmation hand-off."""

    def __init__(self, session_id: str, factory: AgentFactory) -> None:
        self.id = session_id
        self.state = "idle"                       # idle | running | confirm
        self.last_seen = time.monotonic()
        self._lock = threading.Lock()
        self._outbox: queue.Queue[dict[str, Any]] = queue.Queue()
        self._answers: queue.Queue[bool] = queue.Queue()
        self._trace: list[dict[str, Any]] = []
        self._sent = 0
        self.agent, self._conn = factory(self._confirm, self._record)

    # ---- called from the worker thread -----------------------------------
    def _record(self, event: dict[str, Any]) -> None:
        with self._lock:
            self._trace.append(event)

    def _confirm(self, title: str, details: dict[str, Any]) -> bool:
        details = {k: str(v) for k, v in details.items()}
        self._record({"type": "confirm_request", "layer": "execution", "title": title})
        self._outbox.put({"type": "confirm", "title": title, "details": details})
        try:
            approved = self._answers.get(timeout=CONFIRM_TIMEOUT_S)
        except queue.Empty:
            approved = False
        self._record({"type": "confirm_answer", "layer": "execution", "title": title, "approved": approved})
        return approved

    def _run(self, text: str) -> None:
        try:
            event = {"type": "reply", "text": self.agent.respond(text)}
        except AgentConfigError as e:
            event = {"type": "error", "text": str(e)}
        except Exception:
            log.exception("Turn failed")
            event = {"type": "error", "text": "Something went wrong. Please try again."}
        self.state = "idle"
        self._outbox.put(event)

    # ---- called from HTTP handlers ---------------------------------------
    def send(self, text: str) -> dict[str, Any]:
        with self._lock:
            if self.state != "idle":
                raise ApiError(HTTPStatus.CONFLICT, "Please wait for the current reply or confirmation.")
            self.state = "running"
        threading.Thread(target=self._run, args=(text,), daemon=True, name=f"turn-{self.id[:6]}").start()
        return self.wait()

    def answer(self, approved: bool) -> dict[str, Any]:
        with self._lock:
            if self.state != "confirm":
                raise ApiError(HTTPStatus.CONFLICT, "There is nothing to confirm right now.")
            self.state = "running"
        self._answers.put(approved)
        return self.wait()

    def wait(self) -> dict[str, Any]:
        try:
            event = self._outbox.get(timeout=WAIT_SLICE_S)
        except queue.Empty:
            event = {"type": "pending"}
        if event["type"] == "confirm":
            self.state = "confirm"
        with self._lock:
            event["trace"], self._sent = self._trace[self._sent:], len(self._trace)
        return event

    def close(self) -> None:
        try:
            self._conn.close()
        except sqlite3.Error:
            pass


class SessionStore:
    def __init__(self, factory: AgentFactory) -> None:
        self._factory = factory
        self._sessions: dict[str, WebSession] = {}
        self._lock = threading.Lock()

    def create(self) -> WebSession:
        with self._lock:
            self._expire()
            if len(self._sessions) >= MAX_SESSIONS:
                raise ApiError(HTTPStatus.SERVICE_UNAVAILABLE, "Too many open conversations. Try again later.")
            session = WebSession(secrets.token_urlsafe(24), self._factory)
            self._sessions[session.id] = session
            return session

    def get(self, session_id: Any) -> WebSession:
        with self._lock:
            session = self._sessions.get(session_id) if isinstance(session_id, str) else None
        if session is None:
            raise ApiError(HTTPStatus.NOT_FOUND, "This conversation has expired. Start a new one.")
        session.last_seen = time.monotonic()
        return session

    def remove(self, session_id: Any) -> None:
        with self._lock:
            session = self._sessions.get(session_id) if isinstance(session_id, str) else None
            if session and session.state == "idle":
                del self._sessions[session_id]
                session.close()

    def _expire(self) -> None:
        cutoff = time.monotonic() - IDLE_TIMEOUT_S
        for sid in [s for s, v in self._sessions.items() if v.last_seen < cutoff and v.state == "idle"]:
            self._sessions.pop(sid).close()


def make_handler(store: SessionStore, settings: Settings, mode: str, port: int) -> type[BaseHTTPRequestHandler]:
    allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}", f"{settings.web_host}:{port}"}
    ui_template = UI_FILE.read_text(encoding="utf-8")
    public_config = {
        "clinic_name": settings.clinic_name, "clinic_phone": settings.clinic_phone,
        "emergency_number": settings.emergency_number, "mode": mode,
        "model": "scripted mock" if mode == "mock" else settings.model,
        "max_chars": settings.max_user_message_chars,
    }

    class Handler(BaseHTTPRequestHandler):
        server_version = "ClinicAgent"
        sys_version = ""

        def log_message(self, fmt: str, *args: Any) -> None:  # keep request lines out of stderr
            log.debug("%s " + fmt, self.address_string(), *args)

        # ---- plumbing ------------------------------------------------------
        def _send(self, status: HTTPStatus, body: bytes, content_type: str, extra: dict[str, str] | None = None) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Cache-Control", "no-store")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _json(self, status: HTTPStatus, data: dict[str, Any]) -> None:
            self._send(status, json.dumps(data).encode(), "application/json; charset=utf-8")

        def _host_ok(self) -> bool:
            return self.headers.get("Host", "") in allowed_hosts

        def _body(self) -> dict[str, Any]:
            if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json":
                raise ApiError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json.")
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = -1
            if not 0 <= length <= MAX_BODY_BYTES:
                raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Request too large.")
            try:
                data = json.loads(self.rfile.read(length) or b"{}")
            except ValueError:
                raise ApiError(HTTPStatus.BAD_REQUEST, "Invalid JSON.") from None
            if not isinstance(data, dict):
                raise ApiError(HTTPStatus.BAD_REQUEST, "Invalid JSON.")
            return data

        # ---- routes ----------------------------------------------------------
        def do_GET(self) -> None:
            if not self._host_ok():
                return self._json(HTTPStatus.MISDIRECTED_REQUEST, {"error": "Unexpected Host header."})
            if self.path in ("/", "/index.html"):
                nonce = secrets.token_urlsafe(16)
                csp = (f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; "
                       "connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; "
                       "frame-ancestors 'none'")
                page = ui_template.replace("{{NONCE}}", nonce).encode()
                return self._send(HTTPStatus.OK, page, "text/html; charset=utf-8",
                                  {"Content-Security-Policy": csp, "X-Frame-Options": "DENY"})
            if self.path == "/api/config":
                return self._json(HTTPStatus.OK, public_config)
            if self.path == "/healthz":
                return self._json(HTTPStatus.OK, {"ok": True})
            self._json(HTTPStatus.NOT_FOUND, {"error": "Not found."})

        def do_POST(self) -> None:
            if not self._host_ok():
                return self._json(HTTPStatus.MISDIRECTED_REQUEST, {"error": "Unexpected Host header."})
            try:
                body = self._body()
                if self.path == "/api/session":
                    session = store.create()
                    return self._json(HTTPStatus.OK, {"session_id": session.id, "greeting": GREETING})
                if self.path == "/api/reset":
                    store.remove(body.get("session_id"))
                    return self._json(HTTPStatus.OK, {"ok": True})
                session = store.get(body.get("session_id"))
                if self.path == "/api/message":
                    text = body.get("text")
                    if not isinstance(text, str) or not text.strip():
                        raise ApiError(HTTPStatus.BAD_REQUEST, "Message text is required.")
                    return self._json(HTTPStatus.OK, session.send(text[: settings.max_user_message_chars]))
                if self.path == "/api/confirm":
                    if not isinstance(body.get("approved"), bool):
                        raise ApiError(HTTPStatus.BAD_REQUEST, "'approved' must be true or false.")
                    return self._json(HTTPStatus.OK, session.answer(body["approved"]))
                if self.path == "/api/wait":
                    return self._json(HTTPStatus.OK, session.wait())
                raise ApiError(HTTPStatus.NOT_FOUND, "Not found.")
            except ApiError as e:
                self._json(e.status, {"error": str(e)})
            except Exception:
                log.exception("Request failed")
                self._json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Internal error."})

    return Handler


def serve(factory: AgentFactory, settings: Settings, mode: str, host: str, port: int) -> None:
    store = SessionStore(factory)
    httpd = ThreadingHTTPServer((host, port), make_handler(store, settings, mode, port))
    httpd.daemon_threads = True
    shown_host = "localhost" if host in ("127.0.0.1", "localhost") else host
    print(f"{settings.clinic_name} assistant ({mode} mode) running at  http://{shown_host}:{port}")
    print("Press Ctrl+C to stop.", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        httpd.server_close()
