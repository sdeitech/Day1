"""Explicit confirmation: approval is bound to the exact details (hash) and booking version."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any

from psycopg import AsyncConnection

from app.config import get_settings
from app.core.timeutil import fmt_money
from app.db import jb, new_id, one
from app.domains.common.contracts import DomainModule, ProposedDetails
from app.integrations.registry import get_adapter


def details_hash(module: DomainModule, operation: str, proposed: ProposedDetails) -> str:
    payload = {
        "op": operation,
        "provider": proposed.provider_key,
        "material": module.material_fields(proposed.details),
        "total": proposed.total_minor,
        "currency": proposed.currency,
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(raw.encode()).hexdigest()


async def default_payment_method(c: AsyncConnection, user_id: Any) -> dict | None:
    return await one(c, """SELECT * FROM payment_methods WHERE user_id=%(u)s AND status='ACTIVE'
                           ORDER BY created_at LIMIT 1""", {"u": user_id})


async def create_confirmation(c: AsyncConnection, booking: dict, module: DomainModule, operation: str,
                              proposed: ProposedDetails) -> dict:
    """Supersedes older open confirmations for this booking+operation and creates a new PENDING one."""
    await c.execute("""UPDATE booking_confirmations SET status='SUPERSEDED'
                       WHERE booking_id=%(b)s AND operation_type=%(op)s AND status IN ('PENDING','APPROVED')""",
                    {"b": booking["id"], "op": operation})
    rows = [list(r) for r in proposed.summary]
    if operation == "CREATE" and module.descriptor.payment_policy == "AUTHORIZE_THEN_CAPTURE":
        pm = await default_payment_method(c, booking["user_id"])
        if pm:
            label = "TEST card" if pm["is_mock"] else pm["brand"]
            rows.append(["Payment", f"{label} •••• {pm['last4']}: amount is held now and charged only after "
                                    "the provider confirms the booking"])
    adapter = get_adapter(proposed.provider_key)
    summary = {
        "title": proposed.title, "rows": rows, "terms": proposed.terms,
        "total": fmt_money(proposed.total_minor, proposed.currency) if proposed.total_minor is not None else None,
        "is_mock": adapter.is_mock, "provider": adapter.display_name,
    }
    ttl = get_settings().confirmation_ttl_seconds
    return await one(c, """INSERT INTO booking_confirmations
        (id, tenant_id, booking_id, operation_type, booking_version, details_hash, proposed_details, summary,
         total_amount_minor, currency, status, expires_at)
        VALUES (%(id)s, %(t)s, %(b)s, %(op)s, %(v)s, %(h)s, %(pd)s, %(s)s, %(tot)s, %(cur)s, 'PENDING', %(exp)s)
        RETURNING *""",
        {"id": new_id(), "t": booking["tenant_id"], "b": booking["id"], "op": operation, "v": booking["version"],
         "h": details_hash(module, operation, proposed), "pd": jb(proposed.model_dump(mode="json")), "s": jb(summary),
         "tot": proposed.total_minor, "cur": proposed.currency,
         "exp": datetime.now(timezone.utc) + timedelta(seconds=ttl)})


class ApprovalError(Exception):
    def __init__(self, status_code: int, code: str, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.code = code
        self.detail = detail


async def approve(c: AsyncConnection, confirmation_id: Any, user: dict, presented_hash: str) -> dict:
    """Called by the API inside one transaction. Returns the confirmation row."""
    conf = await one(c, """SELECT bc.*, b.user_id AS owner_id, b.tenant_id AS owner_tenant
                           FROM booking_confirmations bc JOIN bookings b ON b.id = bc.booking_id
                           WHERE bc.id=%(id)s FOR UPDATE OF bc""", {"id": confirmation_id})
    if conf is None or str(conf["owner_id"]) != str(user["id"]) or str(conf["owner_tenant"]) != str(user["tenant_id"]):
        raise ApprovalError(404, "NOT_FOUND", "Confirmation not found.")
    if conf["status"] != "PENDING":
        raise ApprovalError(409, f"CONFIRMATION_{conf['status']}", f"This confirmation is already {conf['status'].lower()}.")
    if conf["expires_at"] <= datetime.now(timezone.utc):
        await c.execute("UPDATE booking_confirmations SET status='EXPIRED' WHERE id=%(id)s", {"id": confirmation_id})
        raise ApprovalError(410, "CONFIRMATION_EXPIRED", "This confirmation has expired. Please review the booking again.")
    if presented_hash != conf["details_hash"]:
        raise ApprovalError(409, "DETAILS_CHANGED", "The booking details changed. Please review the latest summary.")
    return await one(c, """UPDATE booking_confirmations SET status='APPROVED', approved_by_user_id=%(u)s, approved_at=now()
                           WHERE id=%(id)s RETURNING *""", {"u": user["id"], "id": confirmation_id})


async def reject(c: AsyncConnection, confirmation_id: Any, user: dict) -> dict:
    conf = await one(c, """SELECT bc.*, b.user_id AS owner_id FROM booking_confirmations bc
                           JOIN bookings b ON b.id = bc.booking_id WHERE bc.id=%(id)s FOR UPDATE OF bc""",
                     {"id": confirmation_id})
    if conf is None or str(conf["owner_id"]) != str(user["id"]):
        raise ApprovalError(404, "NOT_FOUND", "Confirmation not found.")
    if conf["status"] != "PENDING":
        raise ApprovalError(409, f"CONFIRMATION_{conf['status']}", f"This confirmation is already {conf['status'].lower()}.")
    return await one(c, "UPDATE booking_confirmations SET status='REJECTED' WHERE id=%(id)s RETURNING *",
                     {"id": confirmation_id})
