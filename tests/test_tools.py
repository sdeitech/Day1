"""Tool-level tests (no API key needed)."""
import json, pytest
from app import store
from app.domains import common, doctor, florist


@pytest.fixture(autouse=True)
def tmp_db(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB", tmp_path / "t.db")


def data(r):
    return json.loads(r["content"][0]["text"])

run = lambda t, a: t.handler(a)


async def test_florist_order_and_verify():
    r = data(await run(florist.place_order, {"flower": "red roses", "quantity": 20, "delivery_date": "2026-12-12",
                                             "address": "Pune", "user_confirmed": True}))
    assert data(await run(common.verify_booking, {"booking_id": r["booking"]["id"]}))["flower"] == "red rose"


async def test_no_booking_without_confirmation():
    r = data(await run(florist.place_order, {"flower": "red rose", "quantity": 1, "delivery_date": "x",
                                             "address": "y", "user_confirmed": False}))
    assert "error" in r


async def test_out_of_stock_suggests_alternatives():
    r = data(await run(florist.place_order, {"flower": "tulip", "quantity": 5, "delivery_date": "x",
                                             "address": "y", "user_confirmed": True}))
    assert r["error"] == "out_of_stock" and r["alternatives"]


async def test_duplicate_prevented():
    a = {"flower": "sunflower", "quantity": 3, "delivery_date": "x", "address": "y", "user_confirmed": True}
    r1, r2 = data(await run(florist.place_order, a)), data(await run(florist.place_order, a))
    assert r1["booking"]["id"] == r2["booking"]["id"] and r2["duplicate"]


async def test_doctor_book_and_reschedule():
    r = data(await run(doctor.book, {"doctor": "Dr. Iyer", "slot": "Mon 09:00", "patient_name": "A",
                                     "user_confirmed": True}))
    r2 = data(await run(doctor.reschedule, {"booking_id": r["booking"]["id"], "new_slot": "Thu 16:00"}))
    assert r2["slot"] == "Thu 16:00"


async def test_doctor_no_slot():
    r = data(await run(doctor.book, {"doctor": "Dr. Rao", "slot": "Mon 10:00", "patient_name": "A",
                                     "user_confirmed": True}))
    assert r["error"] == "slot_unavailable"
