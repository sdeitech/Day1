"""Saved data survives a restart: bookings, carts, orders, stock and notifications."""

import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from agent.config import Settings
from agent.services import build_services
from agent.services.util import Clock
from agent.storage import Store

NOW = datetime.fromisoformat("2026-12-11T10:00:00+05:30")
USER = "u_store"


class StorageTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)  # runs after the stores below are closed
        self.db = Path(self.tmp.name) / "data.db"
        self.settings = Settings(state_dir=Path(self.tmp.name))

    def services(self):
        store = Store(self.db)
        self.addCleanup(store.close)
        return build_services(self.settings, clock=Clock("Asia/Kolkata", fixed_now=NOW), store=store)

    def test_records_survive_restart(self):
        s = self.services()
        slot = s.clinic.get_available_slots("DR102", "2026-12-12")["slots"][0]["slot_id"]
        appt = s.clinic.book_appointment(USER, "DR102", slot, {"name": "Asha", "phone": "9000000000"})
        stock_before = s.flourish.get_flower_details("FL002")["stock"]
        s.flourish.add_to_cart(USER, "FL002", quantity=2)
        order = s.flourish.checkout_order(
            USER, {"name": "Mom", "phone": "9000000001"},
            {"address": "12 MG Road", "city": "Bengaluru", "date": "2026-12-12", "slot": "evening"})
        s.flourish.add_to_cart(USER, "FL001")
        s.common.send_notification(USER, "sms", "Reminder", related_id=appt["appointment_id"])

        again = self.services()  # a fresh process reading the same file
        appts = again.clinic.get_appointment_details(USER)["appointments"]
        self.assertEqual([a["appointment_id"] for a in appts], [appt["appointment_id"]])
        self.assertEqual(again.flourish.track_flower_order(USER, order["order_id"])["order_id"], order["order_id"])
        self.assertEqual(again.flourish.get_flower_details("FL002")["stock"], stock_before - 2)
        self.assertEqual([l["product_id"] for l in again.flourish.get_cart_details(USER)["lines"]], ["FL001"])
        self.assertEqual(len(again.common.outbox), 1)
        # the booked slot is still taken after the restart
        with self.assertRaises(Exception):
            again.clinic.book_appointment("someone_else", "DR102", slot, {"name": "B", "phone": "1"})

    def test_without_store_nothing_is_written(self):
        s = build_services(self.settings, clock=Clock("Asia/Kolkata", fixed_now=NOW))
        s.flourish.add_to_cart(USER, "FL001")
        self.assertFalse(self.db.exists())


if __name__ == "__main__":
    unittest.main()
