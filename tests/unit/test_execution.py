"""Unit tests for Deterministic Execution Layer: ToolRegistry, schema validation, StateMachine, Retry, Idempotency."""

from __future__ import annotations

import asyncio
import unittest

from app.core.exceptions import StateTransitionError, ToolExecutionError, ToolNotFoundError, ValidationError
from app.execution.idempotency import IdempotencyManager
from app.execution.retry_manager import RetryManager
from app.execution.state_machine import TaskStateMachine
from app.models.task import TaskSpec, TaskStatus
from app.repositories.mock.florist_repo import MockFloristRepository
from app.tools.base import RetryPolicy
from app.tools.florist.check_inventory import CheckInventoryTool
from app.tools.registry import ToolRegistry


class TestExecutionUnit(unittest.TestCase):
    def test_tool_registry_and_schema_validation(self) -> None:
        repo = MockFloristRepository()
        tool = CheckInventoryTool(repo)
        reg = ToolRegistry()
        reg.register(tool)

        with self.assertRaises(ToolNotFoundError):
            reg.get("nonexistent_tool")

        # Bool must be rejected for int field
        with self.assertRaises(ValidationError):
            tool.validate_input({"product_id": "FLW-ROSE-RED", "quantity": True})

        # Unexpected field rejected
        with self.assertRaises(ValidationError):
            tool.validate_input({"product_id": "FLW-ROSE-RED", "quantity": 2, "extra": "bad"})

        # Valid args pass
        cleaned = tool.validate_input({"product_id": "FLW-ROSE-RED", "quantity": 2})
        self.assertEqual(cleaned["quantity"], 2)

    def test_state_machine_transitions(self) -> None:
        task = TaskSpec("T1", "step", "desc", "search_flowers")
        TaskStateMachine.transition(task, TaskStatus.READY)
        TaskStateMachine.transition(task, TaskStatus.RUNNING)
        TaskStateMachine.transition(task, TaskStatus.COMPLETED)
        with self.assertRaises(StateTransitionError):
            TaskStateMachine.transition(task, TaskStatus.PENDING)

    def test_retry_manager_retries_transient_errors(self) -> None:
        calls = {"count": 0}

        async def flaky():
            calls["count"] += 1
            if calls["count"] < 2:
                raise ToolExecutionError("transient blip", retryable=True)
            return {"ok": True}

        res, retries = asyncio.run(
            RetryManager.execute_with_retry(flaky, timeout_seconds=1.0, policy=RetryPolicy(max_retries=2, backoff_seconds=0.005))
        )
        self.assertEqual(res, {"ok": True})
        self.assertEqual(retries, 1)

    def test_idempotency_manager(self) -> None:
        idem = IdempotencyManager()
        k1 = idem.build_key("EXEC-1", "create_order", {"product_id": "A", "quantity": 2})
        k2 = idem.build_key("EXEC-1", "create_order", {"quantity": 2, "product_id": "A"})
        self.assertEqual(k1, k2)
        idem.set(k1, {"order_id": "ORD-123"})
        self.assertEqual(idem.get(k1), {"order_id": "ORD-123"})
