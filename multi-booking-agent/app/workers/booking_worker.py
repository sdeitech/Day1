"""Background worker: runs graph turns and reconciliation jobs from the PostgreSQL job table.

Jobs are claimed with FOR UPDATE SKIP LOCKED and a lease. If a worker dies, the lease expires and
another worker re-claims the job; graph checkpoints and idempotent operations make that safe.
"""
from __future__ import annotations

import asyncio
import os
import signal
import socket
from typing import Any

from app.core.agent import ConversationBusy, init_runtime, run_turn
from app.db import close_pool, conn, one, open_pool, tx
from app.memory.checkpoints import open_checkpointer
from app.memory.conversation import add_assistant_messages
from app.observability.logging import get_logger, setup_logging
from app.orchestration.runtime import rt

log = get_logger("worker")
WORKER_ID = f"{socket.gethostname()}:{os.getpid()}"
LEASE_SECONDS = 120

CLAIM_SQL = """
UPDATE outbox_jobs SET status='RUNNING', locked_by=%(w)s, locked_until=now() + make_interval(secs => %(lease)s),
       attempts=attempts+1, updated_at=now()
WHERE id = (
    SELECT id FROM outbox_jobs
    WHERE (status='READY' AND run_after <= now()) OR (status='RUNNING' AND locked_until < now())
    ORDER BY run_after
    FOR UPDATE SKIP LOCKED
    LIMIT 1)
RETURNING *"""


async def claim_job() -> dict | None:
    async with tx() as c:
        return await one(c, CLAIM_SQL, {"w": WORKER_ID, "lease": LEASE_SECONDS})


async def _finish(job: dict, status: str, error: str | None = None, retry_in: int | None = None,
                  refund_attempt: bool = False) -> None:
    async with tx() as c:
        if retry_in is not None:
            await c.execute("""UPDATE outbox_jobs SET status='READY', run_after=now() + make_interval(secs => %(d)s),
                                 attempts=attempts - %(r)s, last_error=%(e)s, locked_by=NULL, locked_until=NULL, updated_at=now()
                               WHERE id=%(id)s""", {"d": retry_in, "r": 1 if refund_attempt else 0, "e": error, "id": job["id"]})
        else:
            await c.execute("""UPDATE outbox_jobs SET status=%(s)s, last_error=%(e)s, locked_by=NULL, locked_until=NULL,
                                 updated_at=now() WHERE id=%(id)s""", {"s": status, "e": error, "id": job["id"]})


async def process_job(job: dict) -> None:
    payload: dict[str, Any] = job["payload"]
    try:
        if job["job_type"] == "RUN_GRAPH_TURN":
            await run_turn(payload["run_id"])
        elif job["job_type"] == "RECONCILE_OPERATION":
            booking, msgs = await rt().engine.reconcile(payload["operation_id"], int(payload.get("attempt", 1)))
            if msgs and booking.get("conversation_id"):
                async with tx() as c:
                    await add_assistant_messages(c, booking["tenant_id"], booking["conversation_id"], None, msgs)
        await _finish(job, "DONE")
    except ConversationBusy:
        await _finish(job, "READY", "conversation busy", retry_in=1, refund_attempt=True)
    except Exception as exc:  # classified: retried with backoff, then dead-lettered
        log.exception("job failed", extra={"ctx": {"job_id": job["id"], "type": job["job_type"]}})
        if job["attempts"] >= job["max_attempts"]:
            await _finish(job, "DEAD", repr(exc))
        else:
            await _finish(job, "READY", repr(exc), retry_in=min(60, 2 ** job["attempts"]))


async def process_available_jobs(max_jobs: int = 100) -> int:
    """Drain ready jobs once (used by tests)."""
    n = 0
    while n < max_jobs:
        job = await claim_job()
        if job is None:
            return n
        await process_job(job)
        n += 1
    return n


async def worker_loop(stop: asyncio.Event, concurrency: int = 4) -> None:
    async def slot() -> None:
        while not stop.is_set():
            job = await claim_job()
            if job is None:
                try:
                    await asyncio.wait_for(stop.wait(), timeout=0.4)
                except asyncio.TimeoutError:
                    pass
                continue
            await process_job(job)

    await asyncio.gather(*(slot() for _ in range(concurrency)))


async def main() -> None:
    setup_logging()
    await open_pool()
    saver, cp_pool = await open_checkpointer()
    runtime = init_runtime(checkpointer=saver)
    log.info("worker started", extra={"ctx": {"worker": WORKER_ID, "llm_mode": runtime.settings.llm_mode,
                                               "domains": ",".join(runtime.registry.ids())}})
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)
    try:
        await worker_loop(stop)
    finally:
        await cp_pool.close()
        await close_pool()


if __name__ == "__main__":
    asyncio.run(main())
