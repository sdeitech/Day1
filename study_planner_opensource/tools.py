"""
TOOLS = the "hands" of the agent (LangChain version).

These are the same 4 tools as the Claude version, written with LangChain's @tool.
LangChain reads each function's name, docstring and type hints and turns them
into a tool description the model can understand.

No database: tasks are kept in tasks.json next to this script.
"""

import json
from datetime import date
from pathlib import Path

from langchain_core.tools import tool

DATA_FILE = Path(__file__).parent / "tasks.json"


def _load() -> list[dict]:
    if DATA_FILE.exists():
        return json.loads(DATA_FILE.read_text(encoding="utf-8"))
    return []


def _save(tasks: list[dict]) -> None:
    DATA_FILE.write_text(json.dumps(tasks, indent=2), encoding="utf-8")


@tool
def add_task(title: str, due: str, priority: str = "medium", hours: float = 1.0) -> str:
    """Add a study task.

    Args:
        title: what to study or submit, e.g. "DBMS exam prep"
        due: due date in YYYY-MM-DD format
        priority: high, medium or low
        hours: estimated hours of work
    """
    tasks = _load()
    new_id = max((t["id"] for t in tasks), default=0) + 1
    task = {
        "id": new_id,
        "title": title,
        "priority": priority.lower(),
        "due": due,
        "hours": float(hours),
        "done": False,
    }
    tasks.append(task)
    _save(tasks)
    return f"Added task #{new_id}: {json.dumps(task)}"


@tool
def list_tasks() -> str:
    """List all study tasks with id, priority, due date, hours and done status."""
    tasks = _load()
    return json.dumps(tasks, indent=2) if tasks else "No tasks yet."


@tool
def complete_task(task_id: int) -> str:
    """Mark a task as done using its numeric id."""
    tasks = _load()
    for t in tasks:
        if t["id"] == int(task_id):
            t["done"] = True
            _save(tasks)
            return f"Task #{t['id']} '{t['title']}' marked as done."
    return f"Error: no task with id {task_id}."


@tool
def today() -> str:
    """Get today's date in YYYY-MM-DD format."""
    return date.today().isoformat()


ALL_TOOLS = [add_task, list_tasks, complete_task, today]
