"""Audit log and tool execution log writers."""
from __future__ import annotations

import time
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

from app.db import conn, execute, jb, new_id
from app.observability.logging import get_logger
from app.security.data_protection import redact_dict

log = get_logger("audit")


async def audit(tenant_id: Any, actor_type: str, actor_id: Any, action: str,
                target_type: str | None = None, target_id: Any = None, data: dict | None = None, c=None) -> None:
    sql = """INSERT INTO audit_logs (id, tenant_id, actor_type, actor_id, action, target_type, target_id, data)
             VALUES (%(id)s, %(t)s, %(at)s, %(ai)s, %(a)s, %(tt)s, %(ti)s, %(d)s)"""
    params = {"id": new_id(), "t": tenant_id, "at": actor_type, "ai": str(actor_id) if actor_id else None,
              "a": action, "tt": target_type, "ti": str(target_id) if target_id else None,
              "d": jb(redact_dict(data or {}))}
    if c is not None:
        await execute(c, sql, params)
    else:
        async with conn() as cc:
            await execute(cc, sql, params)


@asynccontextmanager
async def tool_call(tool_name: str, provider_key: str | None, side_effect: bool,
                    tenant_id: Any = None, booking_id: Any = None, operation_id: Any = None) -> AsyncIterator[dict]:
    """Times a provider/tool call and writes tool_execution_logs. Never swallows errors."""
    state = {"status": "OK", "error_code": None}
    start = time.monotonic()
    try:
        yield state
    except Exception as exc:  # re-raised below; classified for the log only
        state["status"] = "ERROR"
        state["error_code"] = getattr(exc, "code", type(exc).__name__)
        raise
    finally:
        ms = int((time.monotonic() - start) * 1000)
        try:
            async with conn() as c:
                await execute(c, """INSERT INTO tool_execution_logs
                    (id, tenant_id, booking_id, operation_id, tool_name, provider_key, side_effect, status, error_code, duration_ms)
                    VALUES (%(id)s, %(t)s, %(b)s, %(o)s, %(n)s, %(p)s, %(s)s, %(st)s, %(e)s, %(ms)s)""",
                    {"id": new_id(), "t": tenant_id, "b": booking_id, "o": operation_id, "n": tool_name,
                     "p": provider_key, "s": side_effect, "st": state["status"], "e": state["error_code"], "ms": ms})
        except Exception:  # logging must never break the booking flow, but it is reported
            log.exception("failed to write tool_execution_logs")
