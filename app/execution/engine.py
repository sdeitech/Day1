"""Deterministic async DAG task execution engine."""

from __future__ import annotations

import asyncio
from typing import Any

from app.core.exceptions import GuardrailViolationError, ToolExecutionError, ToolTimeoutError, ValidationError
from app.core.logging import AuditLogger
from app.execution.idempotency import IdempotencyManager
from app.execution.retry_manager import RetryManager
from app.execution.state_machine import TaskStateMachine
from app.guardrails.policy_engine import PolicyEngine
from app.models.execution import ExecutionRecord
from app.models.task import TaskSpec, TaskStatus
from app.tools.registry import ToolRegistry


class ExecutionEngine:
    """Executes validated task plans deterministically respecting dependencies, retries, and guardrails."""

    def __init__(
        self,
        *,
        registry: ToolRegistry,
        guardrails: PolicyEngine,
        idempotency: IdempotencyManager,
        logger: AuditLogger,
        max_tool_invocations: int = 15,
    ) -> None:
        self.registry = registry
        self.guardrails = guardrails
        self.idempotency = idempotency
        self.logger = logger
        self.max_tool_invocations = max_tool_invocations

    @staticmethod
    def _dependencies_met(task: TaskSpec, task_map: dict[str, TaskSpec]) -> bool:
        return all(task_map[dep].status == TaskStatus.COMPLETED for dep in task.dependencies)

    @staticmethod
    def _has_failed_dependency(task: TaskSpec, task_map: dict[str, TaskSpec]) -> bool:
        return any(
            task_map[dep].status in {TaskStatus.FAILED, TaskStatus.CANCELLED, TaskStatus.SKIPPED}
            for dep in task.dependencies
        )

    async def _run_single_task(
        self,
        execution: ExecutionRecord,
        task: TaskSpec,
        task_map: dict[str, TaskSpec],
        resolver: Any = None,
    ) -> None:
        tool = self.registry.get(task.tool)
        try:
            args = resolver(task, task_map) if resolver else dict(task.input)

            if tool.metadata.idempotent and "idempotency_key" in tool.metadata.input_schema:
                args.setdefault("idempotency_key", self.idempotency.build_key(execution.execution_id, task.tool, args))

            # Non-bypassable guardrails check
            self.guardrails.authorize_tool_execution(
                user_id=execution.user_id,
                tool=tool,
                args=args,
                confirmed=execution.confirmed,
                current_invocations=execution.tool_invocations,
                max_invocations=self.max_tool_invocations,
            )

            # Pause before sensitive operation if confirmation has not been granted
            if (tool.metadata.requires_confirmation or task.requires_confirmation) and not execution.confirmed:
                TaskStateMachine.transition(task, TaskStatus.WAITING_FOR_APPROVAL)
                return

            validated_args = tool.validate_input(args)
        except (ToolExecutionError, ValidationError, GuardrailViolationError) as exc:
            task.error = str(exc)
            if task.status == TaskStatus.PENDING:
                TaskStateMachine.transition(task, TaskStatus.READY)
            if task.status == TaskStatus.READY:
                TaskStateMachine.transition(task, TaskStatus.RUNNING)
            TaskStateMachine.transition(task, TaskStatus.FAILED)
            self.logger.log("tool_failed", execution_id=execution.execution_id, task_id=task.task_id, tool=task.tool, error=str(exc))
            return
        task.input = validated_args

        idem_key = validated_args.get("idempotency_key")
        if idem_key:
            cached = self.idempotency.get(idem_key)
            if cached is not None:
                TaskStateMachine.transition(task, TaskStatus.RUNNING)
                task.result = cached
                TaskStateMachine.transition(task, TaskStatus.COMPLETED)
                return

        TaskStateMachine.transition(task, TaskStatus.RUNNING)
        execution.tool_invocations += 1

        def on_retry(attempt: int, err: Exception) -> None:
            task.retry_count = attempt
            self.logger.log("tool_retry", execution_id=execution.execution_id, task_id=task.task_id, tool=task.tool, attempt=attempt, error=str(err))

        try:
            raw_result, retries = await RetryManager.execute_with_retry(
                lambda: tool.run(validated_args),
                timeout_seconds=tool.metadata.timeout_seconds,
                policy=tool.metadata.retry_policy,
                on_retry=on_retry,
            )
            task.retry_count = retries
            verified_result = tool.validate_output(raw_result)
            if idem_key:
                self.idempotency.set(idem_key, verified_result)
            task.result = verified_result
            TaskStateMachine.transition(task, TaskStatus.COMPLETED)
            self.logger.log("tool_completed", execution_id=execution.execution_id, task_id=task.task_id, tool=task.tool)
        except ToolTimeoutError as exc:
            # Never blindly retry non-idempotent mutations on timeout: verify if it already succeeded first.
            recovered = await self._verify_after_timeout(execution, tool.metadata.name, validated_args)
            if recovered is not None:
                task.result = recovered
                TaskStateMachine.transition(task, TaskStatus.COMPLETED)
                self.logger.log("tool_timeout_recovered", execution_id=execution.execution_id, task_id=task.task_id, tool=task.tool)
                return
            task.error = str(exc)
            TaskStateMachine.transition(task, TaskStatus.FAILED)
            self.logger.log("tool_failed", execution_id=execution.execution_id, task_id=task.task_id, tool=task.tool, error=str(exc))
        except (ToolExecutionError, ValidationError, GuardrailViolationError) as exc:
            task.error = str(exc)
            TaskStateMachine.transition(task, TaskStatus.FAILED)
            self.logger.log("tool_failed", execution_id=execution.execution_id, task_id=task.task_id, tool=task.tool, error=str(exc))

    async def _verify_after_timeout(self, execution: ExecutionRecord, tool_name: str, args: dict[str, Any]) -> dict[str, Any] | None:
        idem_key = args.get("idempotency_key")
        if not idem_key:
            return None
        verify_tool_name = None
        if tool_name == "book_appointment" and self.registry.has("verify_appointment"):
            verify_tool_name = "verify_appointment"
            v_args = {"idempotency_key": idem_key, "user_id": execution.user_id}
            key_name = "appointment"
        elif tool_name == "create_order" and self.registry.has("verify_order"):
            verify_tool_name = "verify_order"
            v_args = {"idempotency_key": idem_key, "user_id": execution.user_id}
            key_name = "order"
        else:
            return None

        v_tool = self.registry.get(verify_tool_name)
        res = await v_tool.run(v_args)
        if res.get("verified") and res.get(key_name):
            self.idempotency.set(idem_key, res[key_name])
            return res[key_name]
        return None

    async def execute_plan(self, execution: ExecutionRecord, *, resolver: Any = None) -> None:
        """Execute all tasks in DAG order until completed, failed, or waiting for approval."""
        task_map = {t.task_id: t for t in execution.tasks}

        while True:
            for t in execution.tasks:
                if t.status == TaskStatus.PENDING and self._has_failed_dependency(t, task_map):
                    TaskStateMachine.transition(t, TaskStatus.SKIPPED)
                elif t.status in {TaskStatus.PENDING, TaskStatus.WAITING_FOR_APPROVAL} and self._dependencies_met(t, task_map):
                    if t.status == TaskStatus.PENDING:
                        TaskStateMachine.transition(t, TaskStatus.READY)
                    elif t.status == TaskStatus.WAITING_FOR_APPROVAL and execution.confirmed:
                        TaskStateMachine.transition(t, TaskStatus.READY)

            ready_tasks = [t for t in execution.tasks if t.status == TaskStatus.READY]
            if not ready_tasks:
                break

            await asyncio.gather(*(self._run_single_task(execution, t, task_map, resolver=resolver) for t in ready_tasks))

            if any(t.status == TaskStatus.WAITING_FOR_APPROVAL for t in execution.tasks):
                break
