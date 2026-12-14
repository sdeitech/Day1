"""
TOOLS = the "hands" of the agent.

The model (Claude) can only think and write text. To DO something it calls a tool.
Here we define 4 plain Python functions and register them as tools with the
Claude Agent SDK's @tool decorator.

No database: tasks are kept in a simple JSON file (tasks.json) next to this script.
"""

import json
from datetime import date
from pathlib import Path

from claude_agent_sdk import create_sdk_mcp_server, tool

DATA_FILE = Path(__file__).parent / "tasks.json"


# ---------- tiny "storage" helpers (just a JSON file) ----------
def _load() -> list[dict]:
    if DATA_FILE.exists():
        return json.loads(DATA_FILE.read_text(encoding="utf-8"))
    return []


def _save(tasks: list[dict]) -> None:
    DATA_FILE.write_text(json.dumps(tasks, indent=2), encoding="utf-8")


def _text(msg: str) -> dict:
    """Every tool returns its result in this MCP format."""
    return {"content": [{"type": "text", "text": msg}]}


# ---------- the tools ----------
@tool(
    "add_task",
    "Add a study task. priority must be high, medium or low. due is YYYY-MM-DD. hours is estimated effort.",
    {"title": str, "priority": str, "due": str, "hours": float},
)
async def add_task(args: dict) -> dict:
    tasks = _load()
    new_id = max((t["id"] for t in tasks), default=0) + 1
    task = {
        "id": new_id,
        "title": args["title"],
        "priority": args.get("priority", "medium").lower(),
        "due": args.get("due", ""),
        "hours": float(args.get("hours", 1)),
        "done": False,
    }
    tasks.append(task)
    _save(tasks)
    return _text(f"Added task #{new_id}: {json.dumps(task)}")


@tool("list_tasks", "List all study tasks with their id, priority, due date, hours and status.", {})
async def list_tasks(args: dict) -> dict:
    tasks = _load()
    if not tasks:
        return _text("No tasks yet.")
    return _text(json.dumps(tasks, indent=2))


@tool("complete_task", "Mark a task as done using its numeric id.", {"task_id": int})
async def complete_task(args: dict) -> dict:
    tasks = _load()
    for t in tasks:
        if t["id"] == int(args["task_id"]):
            t["done"] = True
            _save(tasks)
            return _text(f"Task #{t['id']} '{t['title']}' marked as done.")
    return {**_text(f"No task with id {args['task_id']}."), "is_error": True}


@tool("today", "Get today's date (YYYY-MM-DD) so you can reason about deadlines.", {})
async def today(args: dict) -> dict:
    return _text(date.today().isoformat())


# Bundle the tools into an in-process MCP server (runs inside this Python process,
# no network, no separate server to start).
planner_server = create_sdk_mcp_server(
    name="planner",
    version="1.0.0",
    tools=[add_task, list_tasks, complete_task, today],
)

# Tool names as Claude sees them: mcp__<server>__<tool>
TOOL_NAMES = [
    "mcp__planner__add_task",
    "mcp__planner__list_tasks",
    "mcp__planner__complete_task",
    "mcp__planner__today",
]
