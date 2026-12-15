"""Deterministic task state machine enforcing valid transitions."""

from __future__ import annotations

from app.core.exceptions import StateTransitionError
from app.models.task import TaskSpec, TaskStatus

ALLOWED_TRANSITIONS: dict[TaskStatus, set[TaskStatus]] = {
    TaskStatus.PENDING: {
        TaskStatus.READY,
        TaskStatus.WAITING_FOR_USER,
        TaskStatus.WAITING_FOR_APPROVAL,
        TaskStatus.CANCELLED,
        TaskStatus.SKIPPED,
    },
    TaskStatus.READY: {
        TaskStatus.RUNNING,
        TaskStatus.WAITING_FOR_APPROVAL,
        TaskStatus.CANCELLED,
        TaskStatus.SKIPPED,
    },
    TaskStatus.RUNNING: {
        TaskStatus.COMPLETED,
        TaskStatus.FAILED,
        TaskStatus.READY,  # retryable failure returning to READY
        TaskStatus.CANCELLED,
    },
    TaskStatus.WAITING_FOR_USER: {
        TaskStatus.READY,
        TaskStatus.CANCELLED,
    },
    TaskStatus.WAITING_FOR_APPROVAL: {
        TaskStatus.READY,
        TaskStatus.RUNNING,
        TaskStatus.CANCELLED,
    },
    TaskStatus.COMPLETED: set(),
    TaskStatus.FAILED: {TaskStatus.READY, TaskStatus.CANCELLED},
    TaskStatus.CANCELLED: set(),
    TaskStatus.SKIPPED: set(),
}


class TaskStateMachine:
    """Validates and executes TaskStatus transitions."""

    @staticmethod
    def transition(task: TaskSpec, target: TaskStatus) -> None:
        if task.status == target:
            return
        allowed = ALLOWED_TRANSITIONS.get(task.status, set())
        if target not in allowed:
            raise StateTransitionError(f"Invalid transition for task {task.task_id}: {task.status.value} -> {target.value}")
        task.status = target
