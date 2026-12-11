"""Transaction safety: confirmation binding, idempotency, ambiguous timeouts, verification. Mock providers only."""
import asyncio

from app.integrations.providers.mock.base import set_fault
from app.workers.booking_worker import process_available_jobs
from tests.conftest import booking_row, mock_record_count, new_chat, of_type
from tests.integration.test_flows import florist_to_confirmation


async def test_no_booking_without_confirmation(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    b = await booking_row(conf["booking_id"])
    assert b["status"] == "AWAITING_USER_CONFIRMATION" and b["provider_reference"] is None
    assert await mock_record_count() == 0
    msgs = await chat.say("yes")                      # chat text is NOT approval
    assert await mock_record_count() == 0
    assert (await booking_row(conf["booking_id"]))["status"] == "AWAITING_USER_CONFIRMATION"


async def test_wrong_hash_rejected(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    r = await chat.approve(conf, details_hash="0" * 64)
    assert r.status_code == 409 and r.json()["code"] == "DETAILS_CHANGED"
    assert await mock_record_count() == 0


async def test_same_idempotency_key_replays(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    r1 = await chat.approve(conf, key="key-123456", process=False)
    r2 = await chat.approve(conf, key="key-123456", process=False)
    assert r1.status_code == r2.status_code == 202 and r1.json() == r2.json()
    await process_available_jobs()
    assert await mock_record_count() == 1


async def test_concurrent_approvals_create_one_booking(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    r1, r2 = await asyncio.gather(chat.approve(conf, process=False), chat.approve(conf, process=False))
    assert sorted([r1.status_code, r2.status_code]) == [202, 409]
    await process_available_jobs()
    assert await mock_record_count() == 1
    assert (await booking_row(conf["booking_id"]))["status"] == "CONFIRMED"


async def test_duplicate_execution_never_calls_provider_twice(client, runtime):
    from datetime import datetime, timezone
    from app.domains.common.contracts import RequestContext
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    await chat.approve(conf)
    b = await booking_row(conf["booking_id"])
    ctx = RequestContext(tenant_id=str(b["tenant_id"]), user_id=str(b["user_id"]), timezone="Asia/Kolkata",
                         now_utc=datetime.now(timezone.utc))
    msgs = await runtime.engine.execute(ctx, conf["confirmation_id"])   # replayed job
    assert "already processed" in msgs[0]["text"]
    assert await mock_record_count() == 1


async def test_timeout_after_commit_is_reconciled_without_duplicate(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    b = await booking_row(conf["booking_id"])
    await set_fault(b["provider_key"], "timeout_after_commit")
    await chat.approve(conf)                          # runs approval + the reconciliation job
    msgs = await chat.new_messages()
    texts = [m["text"] for m in of_type(msgs, "booking_status")]
    assert any("will NOT book twice" in t for t in texts)
    b = await booking_row(conf["booking_id"])
    assert b["status"] == "CONFIRMED" and b["payment_status"] == "CAPTURED"
    assert await mock_record_count() == 1


async def test_timeout_before_commit_retries_with_same_key(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    b = await booking_row(conf["booking_id"])
    await set_fault(b["provider_key"], "timeout_before_commit")
    await chat.approve(conf)
    b = await booking_row(conf["booking_id"])
    assert b["status"] == "CONFIRMED"
    assert await mock_record_count() == 1


async def test_price_change_requires_new_confirmation(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    b = await booking_row(conf["booking_id"])
    await set_fault(b["provider_key"], "price_change")
    await chat.approve(conf)
    msgs = await chat.new_messages()
    new_conf = of_type(msgs, "confirmation")[0]
    assert "changed the price" in new_conf["text"]
    assert new_conf["details_hash"] != conf["details_hash"]
    assert await mock_record_count() == 0
    b = await booking_row(conf["booking_id"])
    assert b["status"] == "AWAITING_USER_CONFIRMATION" and b["payment_status"] == "PENDING_AUTHORIZATION"
    r = await chat.approve(conf)                     # old approval cannot be reused
    assert r.status_code == 409
    await chat.approve(new_conf)
    assert (await booking_row(conf["booking_id"]))["status"] == "CONFIRMED"


async def test_verification_mismatch_needs_human_and_no_capture(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    b = await booking_row(conf["booking_id"])
    await set_fault(b["provider_key"], "verify_mismatch")
    await chat.approve(conf)
    b = await booking_row(conf["booking_id"])
    assert b["status"] == "NEEDS_HUMAN_INTERVENTION"
    assert b["payment_status"] == "AUTHORIZED"       # held, not charged


async def test_provider_rejection_offers_alternatives_and_voids(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    b = await booking_row(conf["booking_id"])
    await set_fault(b["provider_key"], "unavailable_on_execute")
    await chat.approve(conf)
    msgs = await chat.new_messages()
    b = await booking_row(conf["booking_id"])
    assert b["status"] == "FAILED" and b["payment_status"] == "VOIDED"
    opts = of_type(msgs, "options")
    assert opts and opts[0]["booking_id"] != conf["booking_id"]   # recovery = new linked booking
    nb = await booking_row(opts[0]["booking_id"])
    assert str(nb["previous_booking_id"]) == conf["booking_id"]
