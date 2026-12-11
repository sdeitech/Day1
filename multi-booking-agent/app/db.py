"""PostgreSQL access (psycopg 3 async pool). Business data lives here (source of truth)."""
from __future__ import annotations

import json
import uuid
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

from psycopg import AsyncConnection
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from app.config import get_settings

_pool: AsyncConnectionPool | None = None

CONN_KWARGS = {"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row}


async def open_pool(database_url: str | None = None) -> AsyncConnectionPool:
    global _pool
    if _pool is None:
        _pool = AsyncConnectionPool(
            database_url or get_settings().database_url,
            min_size=1,
            max_size=10,
            kwargs=CONN_KWARGS,
            open=False,
        )
        await _pool.open()
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


def pool() -> AsyncConnectionPool:
    if _pool is None:
        raise RuntimeError("DB pool is not open")
    return _pool


@asynccontextmanager
async def tx() -> AsyncIterator[AsyncConnection]:
    """One database transaction."""
    async with pool().connection() as conn:
        async with conn.transaction():
            yield conn


@asynccontextmanager
async def conn() -> AsyncIterator[AsyncConnection]:
    """Autocommit connection for single reads."""
    async with pool().connection() as c:
        yield c


async def one(c: AsyncConnection, sql: str, params: dict[str, Any] | None = None) -> dict | None:
    cur = await c.execute(sql, params or {})
    return await cur.fetchone()


async def all_rows(c: AsyncConnection, sql: str, params: dict[str, Any] | None = None) -> list[dict]:
    cur = await c.execute(sql, params or {})
    return await cur.fetchall()


async def execute(c: AsyncConnection, sql: str, params: dict[str, Any] | None = None) -> int:
    cur = await c.execute(sql, params or {})
    return cur.rowcount


def jb(value: Any) -> Jsonb:
    """Wrap a value for a jsonb parameter (UUIDs/dates converted to strings)."""
    return Jsonb(json.loads(json.dumps(value, default=str)))


def new_id() -> uuid.UUID:
    return uuid.uuid4()
