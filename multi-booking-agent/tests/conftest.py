"""Test setup: a separate `booking_test` database, OFFLINE parser (no LLM), MOCK providers.

Every test here uses mock providers and the offline keyword parser. None of these tests call the real
Claude model or any real provider.
"""
from __future__ import annotations

import os
import subprocess
import uuid
from datetime import date, timedelta

_base = os.environ.get("DATABASE_URL", "postgresql://booking:booking_dev_pw@localhost:5433/booking")
TEST_DB_URL = _base.rsplit("/", 1)[0] + "/booking_test"
os.environ.update({"DATABASE_URL": TEST_DB_URL, "APP_ENV": "test", "ANTHROPIC_API_KEY": "",
                   "RECONCILE_FIRST_DELAY_SECONDS": "0"})

import psycopg  # noqa: E402
import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402

from app.api.main import app  # noqa: E402
from app.core.agent import init_runtime  # noqa: E402
from app.db import close_pool, conn, open_pool  # noqa: E402
from app.memory.checkpoints import open_checkpointer  # noqa: E402
from app.workers.booking_worker import process_available_jobs  # noqa: E402

TABLES = ["llm_usage_logs", "tool_execution_logs", "audit_logs", "reconciliation_jobs", "outbox_jobs",
          "idempotency_records", "payment_transactions", "booking_operations", "booking_confirmations",
          "booking_events", "bookings", "messages", "workflow_runs", "conversations", "payment_methods", "users",
          "tenants", "mock_providers.records", "mock_providers.applied_changes", "mock_providers.faults",
          "checkpoints", "checkpoint_blobs", "checkpoint_writes"]


def _create_db() -> None:
    admin = TEST_DB_URL.rsplit("/", 1)[0] + "/postgres"
    with psycopg.connect(admin, autocommit=True) as c:
        if not c.execute("SELECT 1 FROM pg_database WHERE datname='booking_test'").fetchone():
            c.execute("CREATE DATABASE booking_test")
    subprocess.run(["alembic", "upgrade", "head"], check=True, env=os.environ.copy())


@pytest_asyncio.fixture(scope="session", loop_scope="session", autouse=True)
async def runtime():
    _create_db()
    await open_pool(TEST_DB_URL)
    saver, cp_pool = await open_checkpointer(TEST_DB_URL)
    await saver.setup()
    rt = init_runtime(checkpointer=saver)
    yield rt
    await cp_pool.close()
    await close_pool()


@pytest_asyncio.fixture(loop_scope="session", autouse=True)
async def clean_db(runtime):
    async with conn() as c:
        await c.execute("TRUNCATE " + ", ".join(TABLES) + " CASCADE")
    yield


@pytest_asyncio.fixture(loop_scope="session")
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


class Chat:
    """Drives one conversation through the real API + the real graph (offline parser, mock providers)."""

    def __init__(self, client: AsyncClient, headers: dict, conversation_id: str):
        self.client, self.headers, self.cid = client, headers, conversation_id
        self.seq = 0

    async def new_messages(self) -> list[dict]:
        r = await self.client.get(f"/api/v1/conversations/{self.cid}/messages", params={"after_seq": self.seq},
                                  headers=self.headers)
        msgs = r.json()["messages"]
        if msgs:
            self.seq = msgs[-1]["seq"]
        return [m["payload"] for m in msgs if m["role"] == "assistant"]

    async def say(self, text: str) -> list[dict]:
        r = await self.client.post(f"/api/v1/conversations/{self.cid}/messages",
                                   json={"client_message_id": uuid.uuid4().hex, "text": text}, headers=self.headers)
        assert r.status_code == 202, r.text
        await process_available_jobs()
        return await self.new_messages()

    async def select(self, options_msg: dict, index: int = 0) -> list[dict]:
        opt = options_msg["options"][index]
        r = await self.client.post(f"/api/v1/conversations/{self.cid}/selections", headers=self.headers, json={
            "booking_id": options_msg["booking_id"], "option_set_id": options_msg["option_set_id"],
            "option_id": opt["option_id"]})
        assert r.status_code == 202, r.text
        await process_available_jobs()
        return await self.new_messages()

    async def approve(self, conf_msg: dict, key: str | None = None, details_hash: str | None = None, process: bool = True):
        r = await self.client.post(f"/api/v1/confirmations/{conf_msg['confirmation_id']}/approve",
                                   json={"details_hash": details_hash or conf_msg["details_hash"]},
                                   headers={**self.headers, "Idempotency-Key": key or uuid.uuid4().hex})
        if process:
            await process_available_jobs()
        return r

    async def action(self, booking_id: str, action: str, fields: dict | None = None) -> list[dict]:
        r = await self.client.post(f"/api/v1/bookings/{booking_id}/actions", headers=self.headers, json={
            "conversation_id": self.cid, "action": action, "fields": fields or {}})
        assert r.status_code == 202, r.text
        await process_available_jobs()
        return await self.new_messages()


async def login(client: AsyncClient, name: str = "Test User") -> dict:
    r = await client.post("/api/v1/dev/login", json={"display_name": name, "timezone": "Asia/Kolkata"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


async def new_chat(client: AsyncClient, name: str = "Test User") -> Chat:
    headers = await login(client, name)
    r = await client.post("/api/v1/conversations", headers=headers)
    chat = Chat(client, headers, r.json()["conversation_id"])
    await chat.new_messages()
    return chat


def of_type(msgs: list[dict], t: str) -> list[dict]:
    return [m for m in msgs if m.get("type") == t]


def next_weekday(weekday: int) -> date:
    """Next given weekday (0=Mon), at least 2 days ahead (safe for 2h notice rules)."""
    d = date.today() + timedelta(days=2)
    while d.weekday() != weekday:
        d += timedelta(days=1)
    return d


async def mock_record_count() -> int:
    async with conn() as c:
        return (await (await c.execute("SELECT count(*) AS n FROM mock_providers.records")).fetchone())["n"]


async def booking_row(booking_id: str) -> dict:
    async with conn() as c:
        return await (await c.execute("SELECT * FROM bookings WHERE id=%(id)s", {"id": booking_id})).fetchone()
