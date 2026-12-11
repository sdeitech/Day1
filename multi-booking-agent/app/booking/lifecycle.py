"""Booking lifecycle state machine. The ONLY place that changes bookings.status."""
from __future__ import annotations

from typing import Any

from psycopg import AsyncConnection

from app.db import jb, new_id, one
from app.security.data_protection import redact_dict

TRANSITIONS: dict[str, set[str]] = {
    "DRAFT": {"COLLECTING_REQUIREMENTS", "SEARCHING", "CANCELLED"},
    "COLLECTING_REQUIREMENTS": {"SEARCHING", "CANCELLED", "EXPIRED"},
    "SEARCHING": {"AVAILABILITY_CHECKED", "COLLECTING_REQUIREMENTS", "FAILED"},
    "AVAILABILITY_CHECKED": {"OPTIONS_PRESENTED", "SEARCHING"},
    "OPTIONS_PRESENTED": {"AWAITING_USER_CONFIRMATION", "SEARCHING", "COLLECTING_REQUIREMENTS", "CANCELLED", "EXPIRED"},
    "AWAITING_USER_CONFIRMATION": {"READY_TO_EXECUTE", "OPTIONS_PRESENTED", "AWAITING_USER_CONFIRMATION",
                                   "CANCELLED", "EXPIRED"},
    "READY_TO_EXECUTE": {"EXECUTING", "AWAITING_USER_CONFIRMATION", "OPTIONS_PRESENTED", "EXPIRED"},
    "EXECUTING": {"VERIFYING", "PENDING_PROVIDER_CONFIRMATION", "FAILED", "UNKNOWN"},
    "PENDING_PROVIDER_CONFIRMATION": {"VERIFYING", "FAILED", "UNKNOWN", "NEEDS_RECONCILIATION"},
    "VERIFYING": {"CONFIRMED", "FAILED", "NEEDS_RECONCILIATION"},
    "UNKNOWN": {"NEEDS_RECONCILIATION", "VERIFYING"},
    "NEEDS_RECONCILIATION": {"VERIFYING", "FAILED", "NEEDS_HUMAN_INTERVENTION"},
    "NEEDS_HUMAN_INTERVENTION": {"VERIFYING", "FAILED", "CANCELLED"},
    # A verified change/cancel of a confirmed booking; or a verified change that does not match (human review).
    "CONFIRMED": {"CANCELLED", "NEEDS_HUMAN_INTERVENTION"},
    "FAILED": set(),
    "CANCELLED": set(),
    "EXPIRED": set(),
}

# Columns that may be updated together with (or without) a status change.
UPDATABLE = {"provider_key", "version", "details", "details_hash", "options", "options_set_id", "title", "inputs",
             "scheduled_start_utc", "timezone", "total_amount_minor", "currency", "provider_reference",
             "verified_at", "payment_status"}
JSON_COLUMNS = {"details", "options", "inputs"}


class InvalidTransition(Exception):
    def __init__(self, from_status: str, to_status: str):
        super().__init__(f"Invalid booking transition {from_status} -> {to_status}")
        self.from_status = from_status
        self.to_status = to_status


async def lock_booking(c: AsyncConnection, booking_id: Any) -> dict:
    row = await one(c, "SELECT * FROM bookings WHERE id=%(id)s FOR UPDATE", {"id": booking_id})
    if row is None:
        raise LookupError(f"booking {booking_id} not found")
    return row


async def add_event(c: AsyncConnection, booking: dict, event_type: str, *, from_status: str | None = None,
                    to_status: str | None = None, actor_type: str = "system", actor_id: Any = None,
                    reason: str | None = None, data: dict | None = None) -> None:
    seq = await one(c, "SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM booking_events WHERE booking_id=%(b)s",
                    {"b": booking["id"]})
    await c.execute(
        """INSERT INTO booking_events (id, tenant_id, booking_id, seq, event_type, from_status, to_status,
                                       actor_type, actor_id, reason_code, data)
           VALUES (%(id)s, %(t)s, %(b)s, %(seq)s, %(e)s, %(f)s, %(to)s, %(at)s, %(ai)s, %(r)s, %(d)s)""",
        {"id": new_id(), "t": booking["tenant_id"], "b": booking["id"], "seq": seq["n"], "e": event_type,
         "f": from_status, "to": to_status, "at": actor_type, "ai": str(actor_id) if actor_id else None,
         "r": reason, "d": jb(redact_dict(data or {}))})


async def update_booking(c: AsyncConnection, booking_id: Any, updates: dict[str, Any], *,
                         event_type: str = "DETAILS_CHANGED", reason: str | None = None,
                         actor_type: str = "system", actor_id: Any = None) -> dict:
    """Update non-status columns (booking row must be locked by the caller's transaction)."""
    booking = await lock_booking(c, booking_id)
    bad = set(updates) - UPDATABLE
    if bad:
        raise ValueError(f"not updatable: {bad}")
    if not updates:
        return booking
    sets = ", ".join(f"{k}=%({k})s" for k in updates)
    params = {k: (jb(v) if k in JSON_COLUMNS and v is not None else v) for k, v in updates.items()}
    params["id"] = booking_id
    row = await one(c, f"UPDATE bookings SET {sets}, updated_at=now() WHERE id=%(id)s RETURNING *", params)
    if "payment_status" in updates and updates["payment_status"] != booking["payment_status"]:
        await add_event(c, row, "PAYMENT_STATUS_CHANGED", from_status=booking["payment_status"],
                        to_status=updates["payment_status"], actor_type=actor_type, actor_id=actor_id, reason=reason)
    elif event_type:
        await add_event(c, row, event_type, actor_type=actor_type, actor_id=actor_id, reason=reason,
                        data={"fields": sorted(updates)})
    return row


async def transition(c: AsyncConnection, booking_id: Any, to_status: str, *, reason: str,
                     actor_type: str = "system", actor_id: Any = None, updates: dict[str, Any] | None = None,
                     data: dict | None = None) -> dict:
    booking = await lock_booking(c, booking_id)
    current = booking["status"]
    if to_status not in TRANSITIONS[current]:
        raise InvalidTransition(current, to_status)
    updates = dict(updates or {})
    bad = set(updates) - UPDATABLE
    if bad:
        raise ValueError(f"not updatable: {bad}")
    sets = ", ".join(["status=%(status)s"] + [f"{k}=%({k})s" for k in updates])
    params = {k: (jb(v) if k in JSON_COLUMNS and v is not None else v) for k, v in updates.items()}
    params.update({"status": to_status, "id": booking_id})
    row = await one(c, f"UPDATE bookings SET {sets}, updated_at=now() WHERE id=%(id)s RETURNING *", params)
    await add_event(c, row, "STATUS_CHANGED", from_status=current, to_status=to_status,
                    actor_type=actor_type, actor_id=actor_id, reason=reason, data=data)
    return row
