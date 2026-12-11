"""LangGraph PostgreSQL checkpointer wiring.

Checkpoints only make workflows resumable. Booking truth is in the business tables.
Run as a module (`python -m app.memory.checkpoints`) to create the checkpoint tables.
"""
from __future__ import annotations

import asyncio

from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from psycopg_pool import AsyncConnectionPool

from app.config import get_settings
from app.db import CONN_KWARGS


async def open_checkpointer(database_url: str | None = None) -> tuple[AsyncPostgresSaver, AsyncConnectionPool]:
    cp_pool = AsyncConnectionPool(
        database_url or get_settings().database_url, min_size=1, max_size=5, kwargs=CONN_KWARGS, open=False
    )
    await cp_pool.open()
    return AsyncPostgresSaver(cp_pool), cp_pool


async def _setup() -> None:
    saver, cp_pool = await open_checkpointer()
    try:
        await saver.setup()
        print("LangGraph checkpoint tables ready.")
    finally:
        await cp_pool.close()


if __name__ == "__main__":
    asyncio.run(_setup())
