"""Plan validation: registered tools, DAG acyclicity, and iteration caps."""

from __future__ import annotations

from app.core.exceptions import PlanningError, ToolNotFoundError
from app.models.execution import ExecutionPlan
from app.tools.registry import ToolRegistry


class PlanValidator:
    """Validates execution plans before any tasks are scheduled."""

    def __init__(self, registry: ToolRegistry, *, max_tasks: int = 12) -> None:
        self.registry = registry
        self.max_tasks = max_tasks

    def validate(self, plan: ExecutionPlan) -> None:
        if len(plan.tasks) > self.max_tasks:
            raise PlanningError(f"Plan exceeds maximum allowed task count ({self.max_tasks}).")

        ids = {t.task_id for t in plan.tasks}
        if len(ids) != len(plan.tasks):
            raise PlanningError("Plan contains duplicate task IDs.")

        # Ensure every tool is registered in ToolRegistry
        for task in plan.tasks:
            if not self.registry.has(task.tool):
                raise ToolNotFoundError(f"Plan references unregistered tool '{task.tool}'.")
            for dep in task.dependencies:
                if dep not in ids:
                    raise PlanningError(f"Task '{task.task_id}' depends on unknown task '{dep}'.")

        # Cycle detection via DFS
        adj = {t.task_id: t.dependencies for t in plan.tasks}
        state: dict[str, int] = {}  # 0=visiting, 1=visited

        def dfs(node: str) -> None:
            if state.get(node) == 0:
                raise PlanningError(f"Cyclic dependency detected involving task '{node}'.")
            if state.get(node) == 1:
                return
            state[node] = 0
            for dep in adj[node]:
                dfs(dep)
            state[node] = 1

        for tid in ids:
            dfs(tid)
