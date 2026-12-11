"""REST API (base path /api/v1). The API never calls providers or the LLM: it validates, records and enqueues."""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from app.api.dependencies import CurrentUser, DevOnly
from app.booking.confirmation import ApprovalError, approve, reject
from app.booking.engine import list_user_bookings
from app.config import get_settings
from app.db import all_rows, conn, jb, new_id, one, tx
from app.integrations.providers.mock.base import FAULT_MODES, clear_faults, list_faults, set_fault
from app.integrations.registry import all_adapters
from app.memory.conversation import create_run
from app.observability.audit import audit
from app.orchestration.runtime import rt
from app.security.authentication import issue_token

router = APIRouter(prefix="/api/v1")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LoginIn(Strict):
    display_name: str = Field(min_length=2, max_length=60)
    timezone: str = "Asia/Kolkata"


class MessageIn(Strict):
    client_message_id: str = Field(min_length=8, max_length=64)
    text: str = Field(min_length=1, max_length=2000)


class SelectionIn(Strict):
    booking_id: UUID
    option_set_id: UUID
    option_id: str = Field(max_length=200)


class ApproveIn(Strict):
    details_hash: str = Field(min_length=64, max_length=64)


class BookingActionIn(Strict):
    conversation_id: UUID
    action: Literal["CANCEL_BOOKING", "RESCHEDULE_BOOKING", "UPDATE_BOOKING", "TRACK_BOOKING", "GET_BOOKING_DETAILS"]
    fields: dict[str, str] = Field(default_factory=dict)


class FaultIn(Strict):
    provider_key: str
    mode: str
    count: int = Field(default=1, ge=1, le=10)


def _err(status: int, code: str, detail: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "detail": detail})


async def _owned_conversation(c, conversation_id: Any, user: dict) -> dict:
    convo = await one(c, "SELECT * FROM conversations WHERE id=%(id)s AND user_id=%(u)s AND tenant_id=%(t)s",
                      {"id": conversation_id, "u": user["id"], "t": user["tenant_id"]})
    if convo is None:
        raise _err(404, "NOT_FOUND", "Conversation not found.")
    return convo


# ------------------------------------------------------------------ system
@router.get("/system/info")
async def system_info() -> dict:
    s = get_settings()
    return {"llm_mode": s.llm_mode, "llm_model": s.llm_model if s.llm_mode == "claude" else None,
            "environment": s.app_env,
            "domains": [{"id": m.descriptor.domain_id, "name": m.descriptor.display_name} for m in rt().registry.all()],
            "providers": [{"key": a.provider_key, "name": a.display_name, "is_mock": a.is_mock} for a in all_adapters()]}


# --------------------------------------------------------------- dev login
@router.post("/dev/login", dependencies=[DevOnly])
async def dev_login(body: LoginIn) -> dict:
    try:
        ZoneInfo(body.timezone)
        tz = body.timezone
    except (ZoneInfoNotFoundError, ValueError):
        tz = "UTC"
    subject = "dev:" + re.sub(r"[^a-z0-9]+", "-", body.display_name.lower()).strip("-")
    async with tx() as c:
        tenant = await one(c, """INSERT INTO tenants (id, name) VALUES (%(id)s, 'default')
                                 ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING *""", {"id": new_id()})
        user = await one(c, """INSERT INTO users (id, tenant_id, external_subject, display_name, timezone)
                               VALUES (%(id)s, %(t)s, %(s)s, %(n)s, %(tz)s)
                               ON CONFLICT (tenant_id, external_subject) DO UPDATE SET timezone=EXCLUDED.timezone
                               RETURNING *""",
                         {"id": new_id(), "t": tenant["id"], "s": subject, "n": body.display_name, "tz": tz})
        pm = await one(c, "SELECT 1 AS x FROM payment_methods WHERE user_id=%(u)s", {"u": user["id"]})
        if pm is None:  # a MOCK tokenized test card (never real card data)
            await c.execute("""INSERT INTO payment_methods (id, tenant_id, user_id, provider_key, provider_token, brand, last4, is_mock)
                               VALUES (%(id)s, %(t)s, %(u)s, 'mock_payments', %(tok)s, 'TEST', '4242', true)""",
                            {"id": new_id(), "t": tenant["id"], "u": user["id"], "tok": f"mock_tok_{new_id().hex}"})
        await audit(tenant["id"], "user", user["id"], "DEV_LOGIN", c=c)
    return {"token": issue_token(user), "user": {"id": str(user["id"]), "display_name": user["display_name"],
                                                 "timezone": user["timezone"]}}


# ------------------------------------------------------------ conversations
@router.post("/conversations", status_code=201)
async def create_conversation(user: dict = CurrentUser) -> dict:
    async with tx() as c:
        convo = await one(c, "INSERT INTO conversations (id, tenant_id, user_id) VALUES (%(id)s, %(t)s, %(u)s) RETURNING *",
                          {"id": new_id(), "t": user["tenant_id"], "u": user["id"]})
        greeting = {"type": "text", "text": "Hi! I can book flowers or a doctor's appointment, and change, cancel or "
                                            "track those bookings. What would you like to do?"}
        await c.execute("""INSERT INTO messages (id, tenant_id, conversation_id, role, content, payload)
                           VALUES (%(id)s, %(t)s, %(c)s, 'assistant', %(txt)s, %(p)s)""",
                        {"id": new_id(), "t": user["tenant_id"], "c": convo["id"], "txt": greeting["text"], "p": jb(greeting)})
    return {"conversation_id": str(convo["id"])}


@router.get("/conversations/{conversation_id}/messages")
async def get_messages(conversation_id: UUID, after_seq: int = 0, user: dict = CurrentUser) -> dict:
    async with conn() as c:
        await _owned_conversation(c, conversation_id, user)
        rows = await all_rows(c, """SELECT seq, role, content, payload, run_id, created_at FROM messages
                                    WHERE conversation_id=%(c)s AND seq > %(s)s ORDER BY seq LIMIT 200""",
                              {"c": conversation_id, "s": after_seq})
        pending = await one(c, """SELECT count(*) AS n FROM workflow_runs WHERE conversation_id=%(c)s
                                  AND status IN ('QUEUED','RUNNING')""", {"c": conversation_id})
    return {"messages": rows, "processing": pending["n"] > 0}


@router.post("/conversations/{conversation_id}/messages", status_code=202)
async def post_message(conversation_id: UUID, body: MessageIn, user: dict = CurrentUser) -> dict:
    async with tx() as c:
        await _owned_conversation(c, conversation_id, user)
        dup = await one(c, "SELECT run_id FROM messages WHERE conversation_id=%(c)s AND client_message_id=%(m)s",
                        {"c": conversation_id, "m": body.client_message_id})
        if dup:  # same client message sent twice: do not process it twice
            return {"run_id": str(dup["run_id"]), "duplicate": True}
        run = await create_run(c, user["tenant_id"], conversation_id, "USER_MESSAGE", {"type": "message", "text": body.text})
        await c.execute("""INSERT INTO messages (id, tenant_id, conversation_id, role, content, payload, client_message_id, run_id)
                           VALUES (%(id)s, %(t)s, %(c)s, 'user', %(txt)s, %(p)s, %(m)s, %(r)s)""",
                        {"id": new_id(), "t": user["tenant_id"], "c": conversation_id, "txt": body.text,
                         "p": jb({"type": "text", "text": body.text}), "m": body.client_message_id, "r": run["id"]})
    return {"run_id": str(run["id"])}


@router.post("/conversations/{conversation_id}/selections", status_code=202)
async def post_selection(conversation_id: UUID, body: SelectionIn, user: dict = CurrentUser) -> dict:
    async with tx() as c:
        await _owned_conversation(c, conversation_id, user)
        b = await one(c, "SELECT id FROM bookings WHERE id=%(b)s AND user_id=%(u)s", {"b": body.booking_id, "u": user["id"]})
        if b is None:
            raise _err(404, "NOT_FOUND", "Booking not found.")
        run = await create_run(c, user["tenant_id"], conversation_id, "SELECTION",
                               {"type": "selection", "booking_id": str(body.booking_id),
                                "option_set_id": str(body.option_set_id), "option_id": body.option_id})
    return {"run_id": str(run["id"])}


@router.get("/runs/{run_id}")
async def get_run(run_id: UUID, user: dict = CurrentUser) -> dict:
    async with conn() as c:
        run = await one(c, """SELECT r.id, r.status, r.error_code, r.trigger, r.created_at, r.finished_at
                              FROM workflow_runs r JOIN conversations cv ON cv.id = r.conversation_id
                              WHERE r.id=%(id)s AND cv.user_id=%(u)s""", {"id": run_id, "u": user["id"]})
    if run is None:
        raise _err(404, "NOT_FOUND", "Run not found.")
    return run


# ------------------------------------------------------------ confirmations
@router.post("/confirmations/{confirmation_id}/approve", status_code=202)
async def approve_confirmation(confirmation_id: UUID, body: ApproveIn, user: dict = CurrentUser,
                               idempotency_key: str | None = Header(default=None, alias="Idempotency-Key")):
    if not idempotency_key or not (8 <= len(idempotency_key) <= 100):
        raise _err(400, "IDEMPOTENCY_KEY_REQUIRED", "An Idempotency-Key header is required.")
    request_hash = hashlib.sha256(json.dumps({"c": str(confirmation_id), "h": body.details_hash}).encode()).hexdigest()
    async with tx() as c:
        prior = await one(c, """SELECT * FROM idempotency_records WHERE tenant_id=%(t)s AND user_id=%(u)s
                                AND scope='approve' AND key=%(k)s FOR UPDATE""",
                          {"t": user["tenant_id"], "u": user["id"], "k": idempotency_key})
        if prior:
            if prior["request_hash"] != request_hash:
                raise _err(409, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was used for a different request.")
            return JSONResponse(prior["response_body"], status_code=prior["response_code"])
        try:
            conf = await approve(c, confirmation_id, user, body.details_hash)
        except ApprovalError as e:
            raise _err(e.status_code, e.code, e.detail)
        booking = await one(c, "SELECT id, conversation_id FROM bookings WHERE id=%(b)s", {"b": conf["booking_id"]})
        run = await create_run(c, user["tenant_id"], booking["conversation_id"], "CONFIRMATION",
                               {"type": "approval", "confirmation_id": str(conf["id"]), "booking_id": str(booking["id"])})
        response = {"run_id": str(run["id"]), "confirmation_id": str(conf["id"]), "status": "APPROVED"}
        await c.execute("""INSERT INTO idempotency_records (id, tenant_id, user_id, scope, key, request_hash, response_code,
                                                            response_body, expires_at)
                           VALUES (%(id)s, %(t)s, %(u)s, 'approve', %(k)s, %(h)s, 202, %(b)s, %(e)s)""",
                        {"id": new_id(), "t": user["tenant_id"], "u": user["id"], "k": idempotency_key, "h": request_hash,
                         "b": jb(response), "e": datetime.now(timezone.utc) + timedelta(hours=24)})
        await audit(user["tenant_id"], "user", user["id"], "BOOKING_APPROVED", "booking_confirmation", conf["id"],
                    {"operation": conf["operation_type"], "details_hash": conf["details_hash"]}, c=c)
    return response


@router.post("/confirmations/{confirmation_id}/reject", status_code=202)
async def reject_confirmation(confirmation_id: UUID, user: dict = CurrentUser) -> dict:
    async with tx() as c:
        try:
            conf = await reject(c, confirmation_id, user)
        except ApprovalError as e:
            raise _err(e.status_code, e.code, e.detail)
        booking = await one(c, "SELECT conversation_id FROM bookings WHERE id=%(b)s", {"b": conf["booking_id"]})
        run = await create_run(c, user["tenant_id"], booking["conversation_id"], "REJECTION",
                               {"type": "rejection", "confirmation_id": str(conf["id"])})
        await audit(user["tenant_id"], "user", user["id"], "BOOKING_REJECTED", "booking_confirmation", conf["id"], c=c)
    return {"run_id": str(run["id"])}


# ----------------------------------------------------------------- bookings
@router.get("/bookings")
async def get_bookings(user: dict = CurrentUser) -> dict:
    return {"bookings": await list_user_bookings(user["tenant_id"], user["id"])}


@router.get("/bookings/{booking_id}")
async def get_booking(booking_id: UUID, user: dict = CurrentUser) -> dict:
    async with conn() as c:
        b = await one(c, """SELECT id, domain_id, status, payment_status, title, provider_reference, provider_key, details,
                                   scheduled_start_utc, timezone, total_amount_minor, currency, version, verified_at,
                                   previous_booking_id, created_at, updated_at
                            FROM bookings WHERE id=%(id)s AND user_id=%(u)s AND tenant_id=%(t)s""",
                        {"id": booking_id, "u": user["id"], "t": user["tenant_id"]})
        if b is None:
            raise _err(404, "NOT_FOUND", "Booking not found.")
        events = await all_rows(c, """SELECT seq, event_type, from_status, to_status, actor_type, reason_code, created_at
                                      FROM booking_events WHERE booking_id=%(id)s ORDER BY seq""", {"id": booking_id})
        payments = await all_rows(c, """SELECT type, status, amount_minor, currency, provider_payment_ref, created_at
                                        FROM payment_transactions WHERE booking_id=%(id)s ORDER BY created_at""",
                                  {"id": booking_id})
    return {"booking": b, "events": events, "payments": payments}


@router.post("/bookings/{booking_id}/actions", status_code=202)
async def booking_action(booking_id: UUID, body: BookingActionIn, user: dict = CurrentUser) -> dict:
    async with tx() as c:
        await _owned_conversation(c, body.conversation_id, user)
        b = await one(c, "SELECT id FROM bookings WHERE id=%(b)s AND user_id=%(u)s AND tenant_id=%(t)s",
                      {"b": booking_id, "u": user["id"], "t": user["tenant_id"]})
        if b is None:
            raise _err(404, "NOT_FOUND", "Booking not found.")
        run = await create_run(c, user["tenant_id"], body.conversation_id, "BOOKING_ACTION",
                               {"type": "booking_action", "booking_id": str(booking_id), "action": body.action,
                                "fields": body.fields})
    return {"run_id": str(run["id"])}


# ------------------------------------------------- dev: provider fault injection
@router.get("/dev/faults", dependencies=[DevOnly])
async def get_faults(user: dict = CurrentUser) -> dict:
    return {"faults": await list_faults(), "modes": list(FAULT_MODES),
            "providers": [a.provider_key for a in all_adapters() if a.is_mock]}


@router.post("/dev/faults", dependencies=[DevOnly])
async def post_fault(body: FaultIn, user: dict = CurrentUser) -> dict:
    if body.provider_key not in {a.provider_key for a in all_adapters() if a.is_mock}:
        raise _err(400, "UNKNOWN_PROVIDER", "Unknown mock provider.")
    if body.mode not in FAULT_MODES:
        raise _err(400, "UNKNOWN_MODE", "Unknown fault mode.")
    await set_fault(body.provider_key, body.mode, body.count)
    return {"ok": True}


@router.delete("/dev/faults", dependencies=[DevOnly])
async def delete_faults(user: dict = CurrentUser) -> dict:
    await clear_faults()
    return {"ok": True}
