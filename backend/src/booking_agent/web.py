"""FastAPI backend exposing the generic agent for a browser frontend.

This is a thin HTTP layer over the existing `core.agent.Agent` /
`DomainConfig` core — no business logic lives here. One session per
browser tab holds one `Agent` instance for one domain, keyed by a
server-generated session id, with a TTL/capacity-bounded in-memory
store (`session_store.py`).

Sessions are still held in process memory only and are lost on
restart — see docs/Operational_Playbook.md for why that is a named
limitation, not something this layer works around. What this layer
does add over the original local-demo version: opt-in API-key
authentication, per-key/IP rate limiting, session TTL/capacity
eviction, security response headers, structured JSON audit logging,
and a liveness endpoint — see docs/Security_Considerations.md and
docs/Operational_Playbook.md for the full picture of what is and is
not covered.
"""

from __future__ import annotations

import time
import uuid
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .audit import log_event, new_request_id
from .config import load_settings
from .core.agent import Agent
from .core.context import TaskState
from .domains import DOMAINS, get_domain
from .ratelimit import FixedWindowRateLimiter
from .session_store import SessionStore

# Built by `npm --prefix frontend run build` (see frontend/vite.config.js
# outDir, which points at <repo root>/web/dist regardless of where this
# backend package is run from). Not present until that build has been
# run; the API still works without it (e.g. consumed by `npm run dev`'s
# Vite dev server). parents[3] = this file's repo root (web.py ->
# booking_agent -> src -> backend -> repo root).
_STATIC_DIR = Path(__file__).resolve().parents[3] / "web" / "dist"


class CreateSessionRequest(BaseModel):
    domain: str


class CreateSessionResponse(BaseModel):
    session_id: str
    domain: str
    label: str
    greeting: str


class MessageRequest(BaseModel):
    message: str


class StateSnapshot(BaseModel):
    slots: dict[str, str]
    missing_fields: list[str]
    availability_status: str | None
    booking_status: str | None
    booking_reference: str | None
    confirmation_status: str | None


class MessageResponse(BaseModel):
    reply: str
    state: StateSnapshot


class DomainInfo(BaseModel):
    key: str
    label: str
    greeting: str
    required_fields: list[str]


def _state_snapshot(state: TaskState) -> StateSnapshot:
    # External API field names (booking_status/booking_reference/
    # confirmation_status) are kept stable for the existing frontend
    # contract even though the internal TaskState now uses generic names
    # (execution_status/execution_reference/approval_status) — see
    # core/context.py.
    return StateSnapshot(
        slots=dict(state.slots),
        missing_fields=state.missing_fields(),
        availability_status=state.availability_status,
        booking_status=state.execution_status,
        booking_reference=state.execution_reference,
        confirmation_status=state.approval_status,
    )


def create_app() -> FastAPI:
    settings = load_settings()
    app = FastAPI(title="Interactive Booking Agent", version="1.0.0")

    cors_origins = list(settings.cors_allow_origins) or ["http://127.0.0.1:5173", "http://localhost:5173"]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["*", "X-API-Key"],
    )

    sessions = SessionStore(ttl_seconds=settings.session_ttl_seconds, max_sessions=settings.max_sessions)
    rate_limiter = FixedWindowRateLimiter(limit_per_minute=settings.rate_limit_per_minute)

    def _authenticate(x_api_key: str | None) -> None:
        """Opt-in auth: enforced only when BOOKING_AGENT_API_KEYS is set.

        Local/CLI usage and this project's own tests are unaffected
        unless that variable is configured — but any enterprise or
        clinical deployment MUST set it (see Security_Considerations.md
        and Operational_Playbook.md).
        """
        if not settings.auth_required:
            return
        if not x_api_key or x_api_key not in settings.api_keys:
            raise HTTPException(status_code=401, detail="Missing or invalid API key")

    def _rate_limit(client_key: str) -> None:
        if not rate_limiter.allow(client_key):
            raise HTTPException(status_code=429, detail="Rate limit exceeded")

    @app.middleware("http")
    async def _request_context(request: Request, call_next):
        request_id = new_request_id()
        start = time.monotonic()
        response = None
        try:
            response = await call_next(request)
            return response
        finally:
            duration_ms = (time.monotonic() - start) * 1000
            log_event(
                "http_request",
                request_id=request_id,
                method=request.method,
                path=request.url.path,
                status_code=getattr(response, "status_code", 500),
                duration_ms=round(duration_ms, 2),
            )
            if response is not None:
                response.headers["X-Request-ID"] = request_id
                response.headers["X-Content-Type-Options"] = "nosniff"
                response.headers["X-Frame-Options"] = "DENY"
                response.headers["Referrer-Policy"] = "no-referrer"
                response.headers["Content-Security-Policy"] = "default-src 'self'"

    @app.get("/healthz")
    def healthz() -> dict:
        return {"status": "ok", "active_sessions": len(sessions)}

    @app.get("/api/domains", response_model=list[DomainInfo])
    def list_domains(request: Request, x_api_key: str | None = Header(default=None)) -> list[DomainInfo]:
        _authenticate(x_api_key)
        _rate_limit(x_api_key or (request.client.host if request.client else "unknown"))
        return [
            DomainInfo(
                key=domain.key,
                label=domain.label,
                greeting=domain.greeting,
                required_fields=list(domain.required_fields),
            )
            for domain in DOMAINS.values()
        ]

    @app.post("/api/sessions", response_model=CreateSessionResponse)
    def create_session(
        request: Request,
        body: CreateSessionRequest,
        x_api_key: str | None = Header(default=None),
    ) -> CreateSessionResponse:
        _authenticate(x_api_key)
        client_key = x_api_key or (request.client.host if request.client else "unknown")
        _rate_limit(client_key)

        try:
            domain = get_domain(body.domain)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        try:
            agent = Agent(domain, settings=load_settings())
        except RuntimeError as exc:
            log_event("session_create_failed", domain=body.domain, reason="no_llm_credential")
            raise HTTPException(status_code=500, detail=str(exc)) from exc

        session_id = uuid.uuid4().hex
        if not sessions.create(session_id, agent):
            log_event("session_create_rejected", domain=body.domain, reason="capacity")
            raise HTTPException(status_code=503, detail="Service at capacity, try again shortly")

        log_event("session_created", session_id=session_id, domain=domain.key)
        return CreateSessionResponse(
            session_id=session_id, domain=domain.key, label=domain.label, greeting=domain.greeting
        )

    @app.post("/api/sessions/{session_id}/messages", response_model=MessageResponse)
    def send_message(
        session_id: str,
        request: Request,
        body: MessageRequest,
        x_api_key: str | None = Header(default=None),
    ) -> MessageResponse:
        _authenticate(x_api_key)
        client_key = x_api_key or (request.client.host if request.client else "unknown")
        _rate_limit(client_key)

        agent = sessions.get(session_id)
        if agent is None:
            raise HTTPException(status_code=404, detail="Unknown or expired session_id")
        if not body.message.strip():
            raise HTTPException(status_code=400, detail="message must not be empty")

        try:
            reply = agent.handle_message(body.message)
        except Exception as exc:
            log_event("message_failed", session_id=session_id, error_type=type(exc).__name__)
            raise HTTPException(status_code=502, detail=f"Agent failed to process the message: {exc}") from exc

        log_event(
            "message_handled",
            session_id=session_id,
            execution_status=agent.state.execution_status,
            approval_status=agent.state.approval_status,
        )
        return MessageResponse(reply=reply, state=_state_snapshot(agent.state))

    @app.delete("/api/sessions/{session_id}")
    def end_session(session_id: str, x_api_key: str | None = Header(default=None)) -> dict:
        _authenticate(x_api_key)
        sessions.delete(session_id)
        log_event("session_ended", session_id=session_id)
        return {"status": "ok"}

    if _STATIC_DIR.exists():
        app.mount("/", StaticFiles(directory=str(_STATIC_DIR), html=True), name="static")

    return app


app = create_app()
