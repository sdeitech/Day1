"""Conversation memory: messages and runs (business tables, not checkpoints)."""
from __future__ import annotations

from typing import Any

from psycopg import AsyncConnection

from app.db import jb, new_id, one


async def add_assistant_messages(c: AsyncConnection, tenant_id: Any, conversation_id: Any, run_id: Any,
                                 payloads: list[dict[str, Any]]) -> None:
    for p in payloads:
        await c.execute("""INSERT INTO messages (id, tenant_id, conversation_id, role, content, payload, run_id)
                           VALUES (%(id)s, %(t)s, %(c)s, 'assistant', %(txt)s, %(p)s, %(r)s)""",
                        {"id": new_id(), "t": tenant_id, "c": conversation_id, "txt": p.get("text") or "",
                         "p": jb(p), "r": run_id})
    await c.execute("UPDATE conversations SET last_activity_at=now() WHERE id=%(c)s", {"c": conversation_id})


async def create_run(c: AsyncConnection, tenant_id: Any, conversation_id: Any, trigger: str, event: dict) -> dict:
    run = await one(c, """INSERT INTO workflow_runs (id, tenant_id, conversation_id, trigger, event, status)
                          VALUES (%(id)s, %(t)s, %(c)s, %(tr)s, %(e)s, 'QUEUED') RETURNING *""",
                    {"id": new_id(), "t": tenant_id, "c": conversation_id, "tr": trigger, "e": jb(event)})
    await c.execute("""INSERT INTO outbox_jobs (id, tenant_id, job_type, dedup_key, payload)
                       VALUES (%(id)s, %(t)s, 'RUN_GRAPH_TURN', %(k)s, %(p)s)""",
                    {"id": new_id(), "t": tenant_id, "k": f"run:{run['id']}", "p": jb({"run_id": str(run["id"])})})
    return run
