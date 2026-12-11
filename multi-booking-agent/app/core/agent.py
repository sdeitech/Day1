"""Universal Booking Agent: the single entry point that runs one graph turn for a conversation."""
from __future__ import annotations

from app.booking.engine import BookingEngine
from app.config import get_settings, validate_startup
from app.core.domain_registry import load_domains
from app.core.offline_parser import OfflineIntentParser
from app.db import conn, one, tx
from app.integrations.registry import any_mock_loaded
from app.memory.conversation import add_assistant_messages
from app.observability.logging import get_logger
from app.orchestration.graph import build_graph
from app.orchestration.runtime import Runtime, rt, set_runtime

log = get_logger("agent")


class ConversationBusy(Exception):
    """Another turn of the same conversation is running; retry shortly."""


def init_runtime(checkpointer=None, with_graph: bool = True) -> Runtime:
    settings = get_settings()
    registry = load_domains(settings.domain_ids)
    validate_startup(settings, any_mock_loaded())
    claude = None
    if settings.anthropic_api_key:
        from app.core.llm import ClaudeIntentParser
        claude = ClaudeIntentParser(settings, registry)
    runtime = Runtime(settings=settings, registry=registry, engine=BookingEngine(registry),
                      offline=OfflineIntentParser(registry), claude=claude)
    if with_graph:
        runtime.graph = build_graph(checkpointer)
    set_runtime(runtime)
    return runtime


async def run_turn(run_id: str) -> None:
    async with conn() as c:
        run = await one(c, "SELECT * FROM workflow_runs WHERE id=%(id)s", {"id": run_id})
        if run is None or run["status"] in ("COMPLETED", "FAILED"):
            return
        conv = await one(c, "SELECT * FROM conversations WHERE id=%(id)s", {"id": run["conversation_id"]})
        user = await one(c, "SELECT * FROM users WHERE id=%(id)s", {"id": conv["user_id"]})

    # One turn per conversation at a time (session advisory lock on a dedicated connection).
    async with conn() as lock_conn:
        got = await one(lock_conn, "SELECT pg_try_advisory_lock(hashtext(%(k)s)) AS ok", {"k": str(conv["id"])})
        if not got["ok"]:
            raise ConversationBusy(str(conv["id"]))
        try:
            async with conn() as c:
                await c.execute("UPDATE workflow_runs SET status='RUNNING', started_at=now() WHERE id=%(id)s", {"id": run_id})
            state_in = {
                "tenant_id": str(conv["tenant_id"]), "user_id": str(conv["user_id"]),
                "conversation_id": str(conv["id"]), "timezone": user["timezone"], "event": run["event"],
                "outbound": [], "llm_calls": 0,
            }
            config = {"configurable": {"thread_id": str(conv["id"])}, "recursion_limit": 50}
            try:
                result = await rt().graph.ainvoke(state_in, config=config)
                outbound = result.get("outbound") or []
                status, error = "COMPLETED", None
            except Exception as exc:  # reported to the user and logged with the stack trace; never silent
                log.exception("graph turn failed", extra={"ctx": {"run_id": run_id}})
                outbound = [{"type": "text", "text": "Sorry, something went wrong while handling that. "
                                                     "Nothing new was booked or charged. Please try again."}]
                status, error = "FAILED", type(exc).__name__
            async with tx() as c:
                await add_assistant_messages(c, conv["tenant_id"], conv["id"], run_id, outbound)
                await c.execute("""UPDATE workflow_runs SET status=%(s)s, error_code=%(e)s, finished_at=now()
                                   WHERE id=%(id)s""", {"s": status, "e": error, "id": run_id})
        finally:
            await lock_conn.execute("SELECT pg_advisory_unlock(hashtext(%(k)s))", {"k": str(conv["id"])})
