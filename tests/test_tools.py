"""Tool tests that need no API key:  python -m pytest -q"""
import os
import tempfile
from datetime import date, timedelta

os.environ["BOOKING_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")

from booking_agent import clinic_tools as c  # noqa: E402
from booking_agent import florist_tools as f  # noqa: E402
from booking_agent.agent_setup import build_agent  # noqa: E402


def next_weekday(name: str) -> str:
    d = date.today() + timedelta(days=1)
    while d.strftime("%a") != name:
        d += timedelta(days=1)
    return d.isoformat()


def test_clinic_flow():
    day = next_weekday("Mon")
    assert "Dentist" in c.list_doctors("Dentist")
    assert "10:00" in c.check_availability(2, day)
    assert c.book_appointment(2, day, "10:00", "Kunika", "9876543210", "tooth pain").startswith("BOOKED")
    assert "10:00" not in c.check_availability(2, day).split(":", 1)[1].split(", ")
    assert c.book_appointment(2, day, "10:00", "Someone", "9876543211").startswith("ERROR")
    assert "APT-1" in c.find_appointments("9876543210")
    assert c.cancel_appointment(1).startswith("CANCELLED")


def test_clinic_validation():
    assert c.check_availability(1, "2020-01-01").startswith("ERROR")
    assert c.book_appointment(1, next_weekday("Tue"), "09:00", "A", "123").startswith("ERROR")
    assert "no free slots" in c.check_availability(2, next_weekday("Tue"))  # dentist off on Tue


def test_florist_flow():
    day = (date.today() + timedelta(days=2)).isoformat()
    assert "OUT OF STOCK" in f.list_products("Basket")
    assert f.place_order(5, 1, "A", "9876543210", day, "morning", "12 MG Road, Pune").startswith("ERROR")
    res = f.place_order(1, 2, "Kunika", "9876543210", day, "evening", "12 MG Road, Pune 411001", "Happy B'day")
    assert res.startswith("CONFIRMED") and "Rs.1798" in res
    assert "CONFIRMED" in f.track_order(1)
    assert f.place_order(1, 1, "A", "9876543210", day, "night", "12 MG Road, Pune").startswith("ERROR")


def test_agents_build():
    for rt in ("clinic", "florist", "auto"):
        assert build_agent(rt).name
