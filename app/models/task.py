"""Task model and supported execution states."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class TaskStatus(str, Enum):
    """Supported deterministic task states."""

    PENDING = "pending"
    READY = "ready"
    RUNNING = "running"
    WAITING_FOR_USER = "waiting_for_user"
    WAITING_FOR_APPROVAL = "waiting_for_approval"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"
    SKIPPED = "skipped"


@dataclass
class TaskSpec:
    """Single decomposed unit of work in an execution plan."""

    task_id: str
    name: str
    description: str
    tool: str
    input: dict[str, Any] = field(default_factory=dict)
    dependencies: list[str] = field(default_factory=list)
    status: TaskStatus = TaskStatus.PENDING
    requires_confirmation: bool = False
    retry_count: int = 0
    result: Any = None
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "task_id": self.task_id,
            "name": self.name,
            "description": self.description,
            "tool": self.tool,
            "input": self.input,
            "dependencies": list(self.dependencies),
            "status": self.status.value,
            "requires_confirmation": self.requires_confirmation,
            "retry_count": self.retry_count,
            "result": self.result,
            "error": self.error,
        }
