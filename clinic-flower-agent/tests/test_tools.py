"""Offline tests for the mock providers and the tool executor (no API key needed).

    python -m unittest discover -s tests -v
"""

from __future__ import annotations

import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from agent.config import Settings
from agent.services import Clock, ServiceError, TransientServiceError, build_services
from agent.tools import ApprovalDecision, ToolExecutor
from agent.tools.definitions import TOOLS

# Friday 11 Dec 2026, 10:00 IST -> "tomorrow" is a Saturday.
FIXED_NOW = datetime(2026, 12, 11, 10, 0)
USER = "user_test"


def make_services(tmp: str, failure_rate: float = 0.0):
    settings = Settings(state_dir=Path(tmp), mock_failure_rate=failure_rate, user_id=USER)
    return settings, build_services(settings, clock=Clock("Asia/Kolkata", FIXED_NOW), failure_seed=1)


class ClinicProviderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        _, self.s = make_services(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_search_doctors_by_alias_includes_next_slot(self):
        docs = self.s.clinic.search_doctors(specialization="dermatologist", lat=12.9756, lng=77.6050)
        self.assertEqual({d["doctor_id"] for d in docs}, {"DR101", "DR102", "DR103", "DR104"})
        self.assertTrue(all("distance_km" in d and "next_available" in d for d in docs))
        self.assertEqual(docs, sorted(docs, key=lambda d: d["distance_km"]))

    def test_saturday_respects_working_days(self):
        self.assertEqual(self.s.clinic.get_available_slots("DR101", "2026-12-12")["slots"], [])  # Mon-Fri only
        self.assertTrue(self.s.clinic.get_available_slots("DR102", "2026-12-12")["slots"])

    def test_no_slots_inside_lead_time(self):
        slots = self.s.clinic.get_available_slots("DR101", "2026-12-11")["slots"]
        self.assertTrue(all(s["start"] >= "2026-12-11T11:00" for s in slots))

    def test_book_is_idempotent_then_reschedule_and_cancel(self):
        slots = self.s.clinic.get_available_slots("DR102", "2026-12-12")["slots"]
        patient = {"name": "Asha", "phone": "+91-90000-00000"}
        appt = self.s.clinic.book_appointment(USER, "DR102", slots[0]["slot_id"], patient)
        again = self.s.clinic.book_appointment(USER, "DR102", slots[0]["slot_id"], patient)
        self.assertEqual(appt["appointment_id"], again["appointment_id"])
        self.assertTrue(again["duplicate_request"])

        with self.assertRaises(ServiceError) as ctx:
            self.s.clinic.book_appointment("someone_else", "DR102", slots[0]["slot_id"], patient)
        self.assertEqual(ctx.exception.code, "slot_unavailable")

        moved = self.s.clinic.reschedule_appointment(USER, appt["appointment_id"], slots[1]["slot_id"])
        self.assertEqual(moved["history"][-1]["event"], "rescheduled")
        # the original slot is free again
        free_ids = [x["slot_id"] for x in self.s.clinic.get_available_slots("DR102", "2026-12-12")["slots"]]
        self.assertIn(slots[0]["slot_id"], free_ids)

        cancelled = self.s.clinic.cancel_appointment(USER, appt["appointment_id"], "plans changed")
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertEqual(cancelled["cancellation_fee_inr"], 0)
        listing = self.s.clinic.get_appointment_details(USER, status="cancelled")
        self.assertEqual(listing["count"], 1)

    def test_booking_requires_patient_contact(self):
        slot = self.s.clinic.get_available_slots("DR102", "2026-12-12")["slots"][0]["slot_id"]
        with self.assertRaises(ServiceError) as ctx:
            self.s.clinic.book_appointment(USER, "DR102", slot, {"name": "Asha"})
        self.assertEqual(ctx.exception.code, "missing_patient_details")


class FlourishProviderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        _, self.s = make_services(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_birthday_search_respects_budget_and_skips_sympathy(self):
        items = self.s.flourish.search_flowers(occasion="bday", max_price=1500)
        self.assertTrue(items)
        self.assertTrue(all(i["price_inr"] <= 1500 for i in items))
        self.assertFalse(any("sympathy" in i["occasions"] for i in items))
        self.assertIn("birthday", items[0]["occasions"])

    def test_out_of_stock_suggests_alternatives(self):
        res = self.s.flourish.check_flower_availability("FL007", 1, "2026-12-12", "Bengaluru")
        self.assertFalse(res["in_stock"])
        self.assertTrue(res["alternatives"])

    def test_same_day_slots_close_after_cutoff(self):
        res = self.s.flourish.check_flower_availability("FL002", 1, "2026-12-11", "Bengaluru")
        self.assertEqual([s["slot"] for s in res["delivery_slots"]], ["afternoon", "evening", "midnight"])

    def test_cart_checkout_and_tracking(self):
        self.s.flourish.add_to_cart(USER, "FL002", 1, "deluxe", ["card"])
        cart = self.s.flourish.get_cart_details(USER)
        self.assertEqual(cart["subtotal_inr"], 799 + 300 + 99)
        order = self.s.flourish.checkout_order(
            USER, {"name": "Riya", "phone": "+91-91111-11111"},
            {"address": "5 Lavelle Rd", "city": "Bengaluru", "date": "2026-12-12", "slot": "evening"},
            "Happy birthday!", "saved_card")
        self.assertEqual(order["total_inr"], 799 + 300 + 99 + 49)
        self.assertEqual(self.s.flourish.get_cart_details(USER)["lines"], [])
        self.assertEqual(self.s.flourish.track_flower_order(USER, order["order_id"])["status"], "confirmed")

    def test_checkout_rejects_unsupported_city_and_empty_cart(self):
        with self.assertRaises(ServiceError) as ctx:
            self.s.flourish.checkout_order(USER, {"name": "R", "phone": "1"},
                                           {"address": "x", "city": "Bengaluru", "date": "2026-12-12",
                                            "slot": "morning"}, None, "saved_card")
        self.assertEqual(ctx.exception.code, "empty_cart")
        with self.assertRaises(ServiceError):
            self.s.flourish.search_flowers(delivery_city="Atlantis")


class ExecutorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        _, self.s = make_services(self.tmp.name)
        self.approvals = []

    def tearDown(self):
        self.tmp.cleanup()

    def executor(self, approve: bool, services=None):
        def approver(req):
            self.approvals.append(req)
            return ApprovalDecision(approve, note=None if approve else "too expensive")
        return ToolExecutor(services or self.s, USER, approver, max_retries=3, retry_base_delay=0,
                            sleep=lambda _: None)

    def test_every_tool_schema_is_well_formed(self):
        names = [t.name for t in TOOLS]
        self.assertEqual(len(names), len(set(names)))
        for t in TOOLS:
            self.assertEqual(t.input_schema["type"], "object")
            self.assertTrue(set(t.input_schema["required"]) <= set(t.input_schema["properties"]), t.name)
        required = {"search_clinics", "search_doctors", "get_doctor_availability", "get_available_slots",
                    "book_appointment", "reschedule_appointment", "cancel_appointment", "get_appointment_details",
                    "search_flowers", "get_flower_details", "check_flower_availability", "add_to_cart",
                    "get_cart_details", "checkout_order", "track_flower_order", "get_user_location",
                    "get_current_datetime", "send_notification", "save_user_preferences"}
        self.assertTrue(required <= set(names))

    def test_declined_approval_blocks_execution(self):
        self.s.flourish.add_to_cart(USER, "FL001", 1)
        out = self.executor(approve=False).run("checkout_order", {
            "recipient": {"name": "R", "phone": "1"},
            "delivery": {"address": "x", "city": "Bengaluru", "date": "2026-12-12", "slot": "morning"},
            "payment_method": "saved_card"})
        self.assertTrue(out.is_error)
        self.assertEqual(json.loads(out.content)["error"]["code"], "user_declined")
        self.assertEqual(len(self.approvals), 1)
        self.assertIn("cart", self.approvals[0].context)            # approval prompt shows the cart
        self.assertTrue(self.s.flourish.get_cart_details(USER)["lines"])  # nothing was bought

    def test_approval_text_uses_names_and_times(self):
        self.executor(approve=False).run("book_appointment", {
            "doctor_id": "DR102", "slot_id": "DR102-20261212-1030", "patient": {"name": "Ravi", "phone": "98"}})
        summary = self.approvals[0].summary
        self.assertIn("Dr. Vikram Shetty", summary)
        self.assertIn("Saturday 12 Dec 2026, 10:30 AM", summary)
        self.assertNotIn("DR102-", summary)

    def test_read_only_tools_skip_approval(self):
        out = self.executor(approve=False).run("search_doctors", {"specialization": "cardiology"})
        self.assertFalse(out.is_error)
        self.assertEqual(self.approvals, [])

    def test_invalid_input_and_unknown_tool(self):
        ex = self.executor(approve=True)
        self.assertEqual(json.loads(ex.run("get_available_slots", {"doctor_id": "DR101"}).content)["error"]["code"],
                         "invalid_input")
        self.assertEqual(json.loads(ex.run("teleport", {}).content)["error"]["code"], "unknown_tool")

    def test_transient_failures_are_retried(self):
        calls = {"n": 0}
        original = self.s.clinic.search_doctors

        def flaky(*a, **k):
            calls["n"] += 1
            if calls["n"] < 3:
                raise TransientServiceError()
            return original(*a, **k)

        self.s.clinic.search_doctors = flaky
        out = self.executor(approve=True).run("search_doctors", {"specialization": "ent"})
        self.assertFalse(out.is_error)
        self.assertEqual(out.attempts, 3)

    def test_retries_exhausted_returns_service_unavailable(self):
        _, flaky_services = make_services(self.tmp.name, failure_rate=1.0)
        out = self.executor(approve=True, services=flaky_services).run("search_flowers", {"occasion": "birthday"})
        self.assertTrue(out.is_error)
        self.assertEqual(json.loads(out.content)["error"]["code"], "service_unavailable")

    def test_preferences_persist_and_feed_location(self):
        ex = self.executor(approve=True)
        ex.run("save_user_preferences", {"preferences": {"patient_name": "Asha",
                                                         "home_location": {"lat": 12.93, "lng": 77.62,
                                                                           "address": "Koramangala"}}})
        _, fresh = make_services(self.tmp.name)  # new session, same state dir
        self.assertEqual(fresh.common.get_user_preferences(USER)["patient_name"], "Asha")
        self.assertEqual(fresh.common.get_user_location(USER)["source"], "saved_preference")


if __name__ == "__main__":
    unittest.main()
