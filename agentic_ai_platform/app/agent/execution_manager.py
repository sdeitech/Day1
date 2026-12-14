"""Execution manager: runs tools for a task and records every run on the task.

Bookings run only through `book()`, which is called after the user's explicit confirmation and
uses the task ID as the idempotency key, so a repeated request can never book twice."""
from __future__ import annotations

import logging

from app.memory.task_state import ExecutionStatus, TaskState
from app.tools.tool_executor import ToolExecutor
from app.tools.tool_registry import ToolContext, ToolResult

from .planner import TaskType

log = logging.getLogger(__name__)


class ExecutionManager:
    def __init__(self, executor: ToolExecutor, memory, db=None):
        self.executor = executor
        self.memory = memory
        self.db = db  # database.models.Database: permanent booking records

    def run(self, task: TaskState, tool: str, params: dict, confirmed: bool = False) -> ToolResult:
        ctx = ToolContext(user_id=task.user_id, conversation_id=task.conversation_id, task_id=task.task_id,
                          confirmed=confirmed, idempotency_key=task.task_id if confirmed else None)
        result = self.executor.execute(tool, params, ctx)
        task.tool_results.append({"tool": result.tool, "success": result.success, "error": result.error,
                                  "retrieved_at": result.retrieved_at.isoformat()})
        return result

    def lookup(self, task: TaskState, task_type: TaskType) -> ToolResult:
        return self.run(task, task_type.info_tool, task_type.info_params(task.collected))

    def search(self, task: TaskState, task_type: TaskType) -> ToolResult:
        return self.run(task, task_type.search_tool, task_type.search_params(task.collected))

    def book(self, task: TaskState, task_type: TaskType) -> ToolResult:
        task.status = ExecutionStatus.EXECUTING
        self.memory.save_task(task)  # visible via /status while the provider call runs
        result = self.run(task, task_type.book_tool, task_type.book_params(task.collected, task.selected_option),
                          confirmed=True)
        if result.success and self.db is not None:
            try:
                self.db.record_booking(task_id=task.task_id, user_id=task.user_id,
                                       conversation_id=task.conversation_id, data=result.data)
            except Exception:  # the booking itself succeeded; don't report it as failed
                log.exception("Could not save booking %s to the database", result.data.get("confirmation_id"))
        return result
