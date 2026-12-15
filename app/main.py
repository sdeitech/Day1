"""Application bootstrap, dependency wiring, and HTTP server entrypoint."""

from __future__ import annotations

import json
import os
import urllib.parse
from dataclasses import dataclass
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from app.agent.orchestrator import AgentOrchestrator
from app.api.routes import ApiRouter
from app.core.config import Settings, get_settings
from app.core.logging import AuditLogger
from app.guardrails.policy_engine import PolicyEngine
from app.integrations.llm.base import LLMProvider
from app.integrations.llm.gemini_provider import GeminiLLMProvider
from app.integrations.llm.heuristic_provider import HeuristicLLMProvider
from app.repositories.mock.clinic_repo import MockClinicRepository
from app.repositories.mock.execution_repo import InMemoryExecutionStore
from app.repositories.mock.florist_repo import MockFloristRepository
from app.tools.clinic.book_appointment import BookAppointmentTool
from app.tools.clinic.cancel_appointment import CancelAppointmentTool
from app.tools.clinic.check_doctor_availability import CheckDoctorAvailabilityTool
from app.tools.clinic.find_doctors import FindDoctorsTool
from app.tools.clinic.get_available_slots import GetAvailableSlotsTool
from app.tools.clinic.reschedule_appointment import RescheduleAppointmentTool
from app.tools.clinic.verify_appointment import VerifyAppointmentTool
from app.tools.common.ask_user import AskUserTool
from app.tools.common.get_current_datetime import GetCurrentDatetimeTool
from app.tools.common.request_confirmation import RequestConfirmationTool
from app.tools.florist.calculate_order_total import CalculateOrderTotalTool
from app.tools.florist.cancel_order import CancelOrderTool
from app.tools.florist.check_delivery_availability import CheckDeliveryAvailabilityTool
from app.tools.florist.check_inventory import CheckInventoryTool
from app.tools.florist.create_order import CreateOrderTool
from app.tools.florist.get_product_details import GetProductDetailsTool
from app.tools.florist.search_flowers import SearchFlowersTool
from app.tools.florist.verify_order import VerifyOrderTool
from app.tools.registry import ToolRegistry

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UI_DIR = os.path.join(BASE_DIR, "ui")


@dataclass
class AgentApp:
    """Wired application container for serving HTTP or programmatic testing."""

    settings: Settings
    clinic_repo: MockClinicRepository
    florist_repo: MockFloristRepository
    store: InMemoryExecutionStore
    registry: ToolRegistry
    guardrails: PolicyEngine
    orchestrator: AgentOrchestrator
    router: ApiRouter
    logger: AuditLogger


def build_application(
    *,
    settings: Settings | None = None,
    llm_provider: LLMProvider | None = None,
    guardrails: PolicyEngine | None = None,
) -> AgentApp:
    """Wire repositories, tools, guardrails, LLM provider, and orchestrator."""
    cfg = settings or get_settings()
    logger = AuditLogger()
    clinic_repo = MockClinicRepository()
    florist_repo = MockFloristRepository()
    store = InMemoryExecutionStore()

    registry = ToolRegistry()
    for tool in (
        GetCurrentDatetimeTool(default_tz=cfg.timezone),
        AskUserTool(),
        RequestConfirmationTool(),
        FindDoctorsTool(clinic_repo),
        CheckDoctorAvailabilityTool(clinic_repo),
        GetAvailableSlotsTool(clinic_repo),
        BookAppointmentTool(clinic_repo),
        VerifyAppointmentTool(clinic_repo),
        CancelAppointmentTool(clinic_repo),
        RescheduleAppointmentTool(clinic_repo),
        SearchFlowersTool(florist_repo),
        GetProductDetailsTool(florist_repo),
        CheckInventoryTool(florist_repo),
        CheckDeliveryAvailabilityTool(florist_repo),
        CalculateOrderTotalTool(florist_repo),
        CreateOrderTool(florist_repo),
        VerifyOrderTool(florist_repo),
        CancelOrderTool(florist_repo),
    ):
        registry.register(tool)

    if llm_provider is None:
        if cfg.llm_provider == "gemini" and cfg.gemini_api_key:
            llm_provider = GeminiLLMProvider(cfg.gemini_api_key, cfg.gemini_model)
        else:
            llm_provider = HeuristicLLMProvider()

    policy = guardrails or PolicyEngine(rate_limit_per_minute=cfg.rate_limit_per_minute)
    orchestrator = AgentOrchestrator(
        settings=cfg,
        llm=llm_provider,
        registry=registry,
        guardrails=policy,
        store=store,
        logger=logger,
    )
    router = ApiRouter(orchestrator, registry)
    return AgentApp(
        settings=cfg,
        clinic_repo=clinic_repo,
        florist_repo=florist_repo,
        store=store,
        registry=registry,
        guardrails=policy,
        orchestrator=orchestrator,
        router=router,
        logger=logger,
    )


def make_handler(app: AgentApp) -> type[SimpleHTTPRequestHandler]:
    """Bind an AgentApp instance to a SimpleHTTPRequestHandler subclass."""

    class AgentHttpHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            super().__init__(*args, directory=UI_DIR, **kwargs)

        def _send_json(self, payload: dict[str, Any], status: int = 200) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0:
                return {}
            return json.loads(self.rfile.read(length).decode("utf-8"))

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path.startswith("/api/"):
                status, data = app.router.handle("GET", parsed.path)
                self._send_json(data, status=status)
                return
            super().do_GET()

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if not parsed.path.startswith("/api/"):
                self._send_json({"error": "Not found"}, status=404)
                return
            try:
                body = self._read_json()
            except (ValueError, UnicodeDecodeError):
                self._send_json({"error": "Invalid JSON body."}, status=400)
                return
            status, data = app.router.handle("POST", parsed.path, body)
            self._send_json(data, status=status)

    return AgentHttpHandler


def main() -> None:
    app = build_application()
    handler_cls = make_handler(app)
    server = ThreadingHTTPServer((app.settings.host, app.settings.port), handler_cls)
    print(f"Modular AI Agent Framework running on http://localhost:{app.settings.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server.")
        server.server_close()


if __name__ == "__main__":
    main()
