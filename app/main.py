"""FastAPI application: chat, business registry and dashboard endpoints, plus the web frontend."""
from __future__ import annotations

import dataclasses
from typing import Any

import httpx
from fastapi import Body, FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.agent.orchestrator import Orchestrator
from app.config import APP_NAME, STATIC_DIR, Settings
from app.database import Database
from app.services.appointments import AppointmentService
from app.services.dispatcher import ToolDispatcher
from app.services.http_adapter import HttpAdapter
from app.services.orders import OrderService
from app.services.registry import BusinessRegistry, RegistryError

APPOINTMENTS_BIZ = "wellness"  # Business 1 id (see businesses.json)
ORDERS_BIZ = "florist"         # Business 2 id


class ChatRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=128)
    message: str = Field(min_length=1, max_length=4000)


class ResetRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=128)


def create_app(settings: Settings | None = None, *, db_path: str | None = None, config_path: str | None = None,
               agent_mode: str | None = None, gemini_api_key: str | None = None,
               anthropic_api_key: str | None = None, http_transport: httpx.BaseTransport | None = None,
               gemini_client: Any = None, claude_client: Any = None) -> FastAPI:
    """Build an isolated app instance. Keyword overrides make it easy to point tests at temp files."""
    settings = settings or Settings.from_env()
    overrides = {k: v for k, v in {"db_path": db_path, "businesses_config_path": config_path,
                                   "agent_mode": agent_mode, "gemini_api_key": gemini_api_key,
                                   "anthropic_api_key": anthropic_api_key}.items()
                 if v is not None}
    settings = dataclasses.replace(settings, **overrides)

    db = Database(settings.db_path)
    db.init()
    appointments, orders = AppointmentService(db), OrderService(db)
    local_services = {"appointments": appointments, "orders": orders}
    registry = BusinessRegistry(settings.businesses_config_path, set(local_services))
    dispatcher = ToolDispatcher(registry, local_services, HttpAdapter(transport=http_transport))
    orchestrator = Orchestrator(settings, registry, dispatcher, gemini_client=gemini_client,
                                claude_client=claude_client)

    def sync_prefixes() -> None:
        for name, service in local_services.items():
            biz = registry.by_local_service(name)
            if biz and biz.get("ref_prefix"):
                service.ref_prefix = biz["ref_prefix"]

    sync_prefixes()

    app = FastAPI(title=APP_NAME, version="1.0.0")
    app.state.settings, app.state.registry, app.state.orchestrator = settings, registry, orchestrator

    # ------------------------------------------------------------------ core
    @app.get("/", include_in_schema=False)
    def index():
        return FileResponse(STATIC_DIR / "index.html")

    @app.get("/api/health")
    def health():
        return {"status": "ok", "app": APP_NAME, "mode": orchestrator.mode, "model": orchestrator.model,
                "providers": [name for name, _ in orchestrator.providers] + ["mock"],
                "businesses": len(registry.list())}

    @app.post("/api/chat")
    def chat(req: ChatRequest):
        return orchestrator.chat(req.session_id, req.message.strip())

    @app.post("/api/chat/reset")
    def reset(req: ResetRequest):
        orchestrator.reset(req.session_id)
        return {"ok": True, "session_id": req.session_id}

    # -------------------------------------------------------------- registry
    @app.get("/api/businesses")
    def list_businesses():
        return {"businesses": registry.list()}

    @app.post("/api/businesses")
    def register_business(payload: dict = Body(...)):
        try:
            business = registry.register(payload)
        except RegistryError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        sync_prefixes()
        return {"ok": True, "business": business}

    # ------------------------------------------------------------- dashboard
    @app.get(f"/api/{APPOINTMENTS_BIZ}/providers")
    def providers(specialty: str | None = None):
        return appointments.list_providers(specialty)

    @app.get(f"/api/{APPOINTMENTS_BIZ}/appointments")
    def list_appointments(patient_name: str | None = None):
        return appointments.list_appointments(patient_name=patient_name)

    @app.get(f"/api/{ORDERS_BIZ}/catalog")
    def catalog(query: str | None = None):
        return orders.list_catalog(query)

    @app.get(f"/api/{ORDERS_BIZ}/orders")
    def list_orders(customer_name: str | None = None):
        return orders.list_orders(customer_name=customer_name)

    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
    return app


_app: FastAPI | None = None


def __getattr__(name: str):
    """`uvicorn app.main:app` builds the app on first access, so importing this module has no side effects."""
    global _app
    if name == "app":
        if _app is None:
            _app = create_app()
        return _app
    raise AttributeError(name)
