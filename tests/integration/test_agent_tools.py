"""Integration tests: agent-to-tool execution, DAG dependencies, failure recovery, memory, and REST API."""

from __future__ import annotations

import asyncio
import unittest

from app.core.exceptions import ToolExecutionError
from app.main import build_application
from app.models.execution import ExecutionStatus
from app.models.task import TaskStatus


class TestAgentToolsIntegration(unittest.TestCase):
    def test_florist_parallel_dependencies_and_deterministic_pricing(self) -> None:
        app = build_application()
        rec = asyncio.run(
            app.orchestrator.execute(
                user_id="u1",
                session_id="s1",
                message="Customer name Rahul Verma, contact 9876543210. Order 2 Red Roses luxury box to Koramangala on tomorrow.",
            )
        )
        self.assertEqual(rec.status, ExecutionStatus.WAITING_FOR_APPROVAL)
        by_id = {t.task_id: t for t in rec.tasks}
        self.assertEqual(by_id["T1"].status, TaskStatus.COMPLETED)
        self.assertEqual(by_id["T2"].status, TaskStatus.COMPLETED)
        self.assertEqual(by_id["T3"].status, TaskStatus.COMPLETED)
        self.assertEqual(by_id["T4"].status, TaskStatus.COMPLETED)
        self.assertEqual(by_id["T5"].status, TaskStatus.WAITING_FOR_APPROVAL)
        # 2 * 60 = 120 + 150 (luxury box) = 270; tax 5% = 13.5; delivery Koramangala = 80 -> 363.5
        self.assertEqual(by_id["T4"].result["total_amount"], 363.5)

    def test_dependency_blocking_skips_downstream_on_failure(self) -> None:
        app = build_application()
        rec = asyncio.run(
            app.orchestrator.execute(
                user_id="u1",
                session_id="s2",
                message="Customer name Rahul, contact 9876543210. Order 2 Purple Orchids classic wrap to Koramangala on tomorrow.",
            )
        )
        self.assertEqual(rec.status, ExecutionStatus.FAILED)
        by_id = {t.task_id: t for t in rec.tasks}
        self.assertEqual(by_id["T4"].status, TaskStatus.FAILED)
        self.assertEqual(by_id["T5"].status, TaskStatus.SKIPPED)
        self.assertEqual(by_id["T6"].status, TaskStatus.SKIPPED)

    def test_transient_tool_failure_retries_and_succeeds(self) -> None:
        app = build_application()
        find_tool = app.registry.get("find_doctors")
        orig_run = find_tool.run
        calls = {"n": 0}

        async def flaky_run(args):
            calls["n"] += 1
            if calls["n"] == 1:
                raise ToolExecutionError("Temporary clinic directory timeout", retryable=True)
            return await orig_run(args)

        find_tool.run = flaky_run  # type: ignore[method-assign]
        rec = asyncio.run(
            app.orchestrator.execute(
                user_id="u1",
                session_id="s3",
                message="My name is Priya Nair, phone 9876543210. Book a dermatologist tomorrow afternoon.",
            )
        )
        self.assertEqual(rec.status, ExecutionStatus.WAITING_FOR_APPROVAL)
        self.assertEqual(rec.tasks[0].retry_count, 1)

    def test_short_term_context_persistence_and_rest_api_routes(self) -> None:
        app = build_application()
        s, health = app.router.handle("GET", "/api/v1/health")
        self.assertEqual(s, 200)
        self.assertEqual(health["registered_tools"], 18)

        s, tools = app.router.handle("GET", "/api/v1/tools")
        self.assertEqual(s, 200)
        self.assertEqual(len(tools["tools"]), 18)

        s1, turn1 = app.router.handle(
            "POST", "/api/v1/agent/chat", {"user_id": "u1", "session_id": "api-s1", "message": "I need a bouquet."}
        )
        self.assertEqual(s1, 200)
        self.assertEqual(turn1["status"], "waiting_for_user")

        s2, turn2 = app.router.handle(
            "POST",
            "/api/v1/agent/chat",
            {
                "user_id": "u1",
                "session_id": "api-s1",
                "message": "Red roses, classic wrap, quantity 2, deliver to Koramangala tomorrow, customer name Neeraj, contact 9876543210",
            },
        )
        self.assertEqual(s2, 200)
        self.assertEqual(turn2["status"], "waiting_for_approval")
        exec_id = turn2["execution_id"]

        s_exec, fetched = app.router.handle("GET", f"/api/v1/agent/executions/{exec_id}")
        self.assertEqual(s_exec, 200)
        self.assertEqual(fetched["execution_id"], exec_id)

        s_tasks, task_list = app.router.handle("GET", f"/api/v1/agent/tasks/{exec_id}")
        self.assertEqual(s_tasks, 200)
        self.assertEqual(len(task_list["tasks"]), 6)

        s_conf, confirmed = app.router.handle("POST", f"/api/v1/agent/confirm/{exec_id}", {"user_id": "u1"})
        self.assertEqual(s_conf, 200)
        self.assertEqual(confirmed["status"], "completed")
        self.assertIn("Order confirmed and verified", confirmed["response_text"])
