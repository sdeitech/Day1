"""Security (isolation, auth) and persistence (resume after restart). Mock providers, offline parser."""
import uuid

from app.memory.checkpoints import open_checkpointer
from app.orchestration.graph import build_graph
from tests.conftest import TEST_DB_URL, login, new_chat, of_type
from tests.integration.test_flows import florist_to_confirmation


async def test_other_user_cannot_see_or_approve(client):
    chat = await new_chat(client, "Alice")
    conf = await florist_to_confirmation(chat)
    bob = await login(client, "Bob")
    r = await client.get(f"/api/v1/bookings/{conf['booking_id']}", headers=bob)
    assert r.status_code == 404
    r = await client.post(f"/api/v1/confirmations/{conf['confirmation_id']}/approve",
                          json={"details_hash": conf["details_hash"]}, headers={**bob, "Idempotency-Key": uuid.uuid4().hex})
    assert r.status_code == 404
    r = await client.get(f"/api/v1/conversations/{chat.cid}/messages", headers=bob)
    assert r.status_code == 404
    assert (await client.get("/api/v1/bookings", headers=bob)).json()["bookings"] == []


async def test_requires_authentication(client):
    assert (await client.get("/api/v1/bookings")).status_code == 401
    assert (await client.get("/api/v1/bookings", headers={"Authorization": "Bearer nope"})).status_code == 401


async def test_approve_requires_idempotency_key(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    r = await client.post(f"/api/v1/confirmations/{conf['confirmation_id']}/approve",
                          json={"details_hash": conf["details_hash"]}, headers=chat.headers)
    assert r.status_code == 400


async def test_system_info_exposes_no_secrets(client):
    body = (await client.get("/api/v1/system/info")).text.lower()
    assert "sk-ant" not in body and "jwt" not in body and "token" not in body
    assert "offline" in body


async def test_conversation_resumes_after_restart(client, runtime):
    chat = await new_chat(client)
    await chat.say("Book a bouquet of 20 red roses for tomorrow")
    # Simulate a worker restart: brand-new checkpointer connection and compiled graph.
    saver, cp_pool = await open_checkpointer(TEST_DB_URL)
    old_graph = runtime.graph
    runtime.graph = build_graph(saver)
    try:
        await chat.say("12 MG Road, Bengaluru")
        msgs = await chat.say("Priya")
        assert of_type(msgs, "options"), msgs           # earlier answers were kept
    finally:
        runtime.graph = old_graph
        await cp_pool.close()
