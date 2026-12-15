"""Task memory helper summarizing task states, tool outputs, and confirmations."""

from __future__ import annotations

from typing import Any

from app.models.execution import ExecutionRecord
from app.models.task import TaskStatus


class TaskMemory:
    """Provides structured read views over an execution's task DAG."""

    @staticmethod
    def snapshot(execution: ExecutionRecord) -> dict[str, Any]:
        return {
            "execution_id": execution.execution_id,
            "intent": execution.intent,
            "confirmed": execution.confirmed,
            "completed": [t.task_id for t in execution.tasks if t.status == TaskStatus.COMPLETED],
            "pending": [t.task_id for t in execution.tasks if t.status in {TaskStatus.PENDING, TaskStatus.READY}],
            "waiting_for_approval": [t.task_id for t in execution.tasks if t.status == TaskStatus.WAITING_FOR_APPROVAL],
            "failed": [t.task_id for t in execution.tasks if t.status == TaskStatus.FAILED],
            "results": {t.tool: t.result for t in execution.tasks if t.result is not None},
        }
