import psycopg
import pytest

from app.booking.lifecycle import TRANSITIONS, InvalidTransition, transition
from app.db import new_id, one, tx


async def _booking(status: str = "DRAFT") -> str:
    async with tx() as c:
        t = await one(c, "INSERT INTO tenants (id, name) VALUES (%(id)s, 'lc') RETURNING id", {"id": new_id()})
        u = await one(c, "INSERT INTO users (id, tenant_id, external_subject, display_name) VALUES (%(id)s, %(t)s, 's', 'n') RETURNING id",
                      {"id": new_id(), "t": t["id"]})
        b = await one(c, """INSERT INTO bookings (id, tenant_id, user_id, domain_id, status) VALUES (%(id)s, %(t)s, %(u)s, 'x', %(s)s)
                            RETURNING id""", {"id": new_id(), "t": t["id"], "u": u["id"], "s": status})
    return b["id"]


async def test_valid_path_records_events():
    bid = await _booking()
    async with tx() as c:
        for s in ("SEARCHING", "AVAILABILITY_CHECKED", "OPTIONS_PRESENTED", "AWAITING_USER_CONFIRMATION"):
            await transition(c, bid, s, reason="test")
        n = await one(c, "SELECT count(*) AS n FROM booking_events WHERE booking_id=%(b)s", {"b": bid})
    assert n["n"] == 4


async def test_invalid_transition_rejected():
    bid = await _booking()
    with pytest.raises(InvalidTransition):
        async with tx() as c:
            await transition(c, bid, "CONFIRMED", reason="llm said so")


async def test_confirmed_only_through_verifying():
    sources = [s for s, targets in TRANSITIONS.items() if "CONFIRMED" in targets]
    assert sources == ["VERIFYING"]


async def test_db_refuses_confirmed_without_verification():
    bid = await _booking()
    with pytest.raises(psycopg.errors.CheckViolation):
        async with tx() as c:
            await c.execute("UPDATE bookings SET status='CONFIRMED' WHERE id=%(b)s", {"b": bid})


async def test_terminal_states_have_no_exit():
    for s in ("FAILED", "CANCELLED", "EXPIRED"):
        assert TRANSITIONS[s] == set()
