"""Framework REST API router (v1 endpoints)."""

from __future__ import annotations

import asyncio
import re
from typing import Any

from app.agent.orchestrator import AgentOrchestrator
from app.api.schemas import validate_chat_request, validate_confirm_request, validate_execute_request
from app.core.exceptions import GuardrailViolationError, ValidationError
from app.tools.registry import ToolRegistry


class ApiRouter:
    """Routes REST API v1 requests to the AgentOrchestrator and ToolRegistry."""

    def __init__(self, orchestrator: AgentOrchestrator, registry: ToolRegistry) -> None:
        self.orchestrator = orchestrator
        self.registry = registry

    def handle(self, method: str, path: str, body: dict[str, Any] | None = None) -> tuple[int, dict[str, Any]]:
        try:
            if method == "GET":
                if path == "/api/v1/health":
                    return 200, {
                        "status": "ok",
                        "app": self.orchestrator.settings.app_name,
                        "timezone": self.orchestrator.settings.timezone,
                        "llm_provider": self.orchestrator.settings.llm_provider,
                        "registered_tools": len(self.registry.list_tools()),
                    }
                if path == "/api/v1/tools":
                    return 200, {"tools": self.registry.list_tools()}

                m_exec = re.fullmatch(r"/api/v1/agent/executions/([A-Za-z0-9_-]+)", path)
                if m_exec:
                    rec = self.orchestrator.store.get_execution(m_exec.group(1))
                    if not rec:
                        return 404, {"error": f"Execution '{m_exec.group(1)}' not found."}
                    return 200, rec.to_dict()

                m_tasks = re.fullmatch(r"/api/v1/agent/tasks/([A-Za-z0-9_-]+)", path)
                if m_tasks:
                    rec = self.orchestrator.store.get_execution(m_tasks.group(1))
                    if not rec:
                        return 404, {"error": f"Execution '{m_tasks.group(1)}' not found."}
                    return 200, {"execution_id": rec.execution_id, "tasks": [t.to_dict() for t in rec.tasks]}

                return 404, {"error": "Endpoint not found."}

            if method == "POST":
                payload = body or {}
                if path == "/api/v1/agent/chat":
                    req = validate_chat_request(payload)
                    rec = asyncio.run(
                        self.orchestrator.chat(
                            session_id=req.get("session_id") or f"sess-{req['user_id']}",
                            user_id=req["user_id"],
                            message=req["message"],
                        )
                    )
                    return 200, rec.to_dict()

                if path == "/api/v1/agent/execute":
                    req = validate_execute_request(payload)
                    rec = asyncio.run(
                        self.orchestrator.execute(
                            user_id=req["user_id"],
                            session_id=req.get("session_id"),
                            message=req["message"],
                            confirmed=bool(req.get("confirmed", False)),
                        )
                    )
                    return 200, rec.to_dict()

                m_conf = re.fullmatch(r"/api/v1/agent/confirm/([A-Za-z0-9_-]+)", path)
                if m_conf:
                    req = validate_confirm_request(payload)
                    rec = asyncio.run(self.orchestrator.confirm(m_conf.group(1), req["user_id"]))
                    return 200, rec.to_dict()

                m_canc = re.fullmatch(r"/api/v1/agent/cancel/([A-Za-z0-9_-]+)", path)
                if m_canc:
                    req = validate_confirm_request(payload)
                    rec = asyncio.run(self.orchestrator.cancel(m_canc.group(1), req["user_id"]))
                    return 200, rec.to_dict()

                return 404, {"error": "Endpoint not found."}

            return 405, {"error": f"Method {method} not allowed."}
        except ValidationError as exc:
            return 400, {"error": str(exc)}
        except GuardrailViolationError as exc:
            return 403, {"error": str(exc)}
