"""Run: python test_tools.py  (tests deterministic tools, no API key needed)"""
from datetime import date, timedelta
import importlib.util, sys
spec = importlib.util.spec_from_file_location("tools", "health_assistant/tools.py")
t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)

t.DATA = t.Path("test_appointments.json")
if t.DATA.exists(): t.DATA.unlink()
d = date.today() + timedelta(days=1)
if d.weekday() == 6: d += timedelta(days=1)
d = d.isoformat()

assert len(t.list_doctors("cardio")["doctors"]) == 1
assert "09:00" in t.find_available_slots("D1", d)["slots"]
b = t.book_appointment("D1", d, "09:00", "Test User", "9876543210")
assert b["status"] == "success", b
# failure case: double booking must be rejected
assert t.book_appointment("D1", d, "09:00", "Other", "9123456789")["status"] == "error"
assert "09:00" not in t.find_available_slots("D1", d)["slots"]
assert t.find_available_slots("D9", d)["status"] == "error"
assert t.find_available_slots("D1", "2020-01-01")["status"] == "error"
assert t.cancel_appointment(b["booking"]["booking_id"])["status"] == "success"
assert "09:00" in t.find_available_slots("D1", d)["slots"]
assert t.calculate("1200*0.18")["result"] == 216.0
assert t.calculate("__import__('os')")["status"] == "error"
print("weather:", t.get_weather("Mohali")["status"])
t.DATA.unlink()
print("All tool tests passed")
