"""Checks the booking tools and API routes without calling any model: python test_tools.py"""
import datetime as dt

from fastapi.testclient import TestClient

import agent as b
from api import app

tomorrow = (dt.date.today() + dt.timedelta(days=1)).isoformat()
yesterday = (dt.date.today() - dt.timedelta(days=1)).isoformat()


def raises(fn, *args):
    try:
        fn(*args)
    except ValueError:
        return True
    return False


# clinic: booking removes the slot, double-booking and past dates fail
assert "10:00" in b.get_available_slots("Dr. Rao", tomorrow)
appt = b.book_appointment("Dr. Rao", tomorrow, "10:00", "Asha", "9999999999")
assert appt["id"].startswith("APT-")
assert "10:00" not in b.get_available_slots("Dr. Rao", tomorrow)
assert raises(b.book_appointment, "Dr. Rao", tomorrow, "10:00", "Ravi", "1")
assert raises(b.get_available_slots, "Dr. Rao", yesterday)
assert raises(b.get_available_slots, "Dr. Who", tomorrow)

# times: 12-hour input is converted in code, not by the model
assert [b.parse_time(x) for x in ["5pm", "5 PM", "5:30 p.m.", "17:00", "12am", "12pm", "9"]] == \
    ["17:00", "17:00", "17:30", "17:00", "00:00", "12:00", "09:00"]
assert raises(b.parse_time, "13pm") and raises(b.parse_time, "soon")
assert b.check_time("Dr. Rao", tomorrow, "5pm")["available"] is False
c = b.check_time("Dr. Rao", tomorrow, "3 pm")
assert c["available"] is True and c["requested"] == "15:00 (3:00 PM)"

# flower shop: stock decrements, over-ordering fails
order = b.place_order("Orchid Pot", 2, tomorrow, "Asha", "MG Road")
assert order["total_inr"] == 2 * 1499 and b.PRODUCTS["Orchid Pot"]["stock"] == 1
assert raises(b.place_order, "Orchid Pot", 2, tomorrow, "Asha", "MG Road")

# tool errors are returned to the model, not raised
result, is_error = b.run_tool({"list_doctors": b.list_doctors}, "nope", {})
assert is_error and result.startswith("Error")

# API routes
api = TestClient(app)
assert api.get("/health").json()["ok"] is True
assert {x["id"] for x in api.get("/businesses").json()} == {"clinic", "flower"}
assert api.get("/bookings/clinic").json()[0]["id"] == appt["id"]
assert api.get("/bookings/nope").status_code == 404
assert api.post("/chat", json={"session_id": "x" * 10, "business": "nope", "message": "hi"}).status_code == 404
assert api.post("/chat", json={"session_id": "x" * 10, "business": "clinic", "message": ""}).status_code == 422

print("all checks passed")
