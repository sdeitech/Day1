"""Tests for the booking rules. No AI, no network: python -m unittest -v"""
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

import store

NOW = datetime(2026, 12, 14, 11, 0)  # a Monday, 11:00
MON, TUE, SAT = "2026-12-14", "2026-12-15", "2026-12-19"


class StoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        store.DATA_FILE = Path(self.tmp.name) / "bookings.json"

    def tearDown(self):
        self.tmp.cleanup()

    def test_book_and_find(self):
        b = store.book("D1", TUE, "10:00", "Asha", "98765-43210", now=NOW)
        found = store.find_bookings("9876543210")
        self.assertEqual([f["booking_id"] for f in found], [b["booking_id"]])

    def test_no_double_booking(self):
        store.book("D1", TUE, "10:00", "Asha", "9876543210", now=NOW)
        with self.assertRaises(store.BookingError):
            store.book("D1", TUE, "10:00", "Ravi", "9123456780", now=NOW)
        store.book("D2", TUE, "10:00", "Ravi", "9123456780", now=NOW)  # other doctor is fine

    def test_free_slots_drop_taken_and_past(self):
        store.book("D1", MON, "14:00", "Asha", "9876543210", now=NOW)
        slots = store.free_slots("D1", MON, now=NOW)
        self.assertNotIn("14:00", slots)
        self.assertNotIn("10:30", slots)  # already passed today
        self.assertEqual(slots[0], "11:30")

    def test_rejects_bad_requests(self):
        bad = [
            ("D9", TUE, "10:00"),          # unknown doctor
            ("D1", "2026-12-13", "10:00"),  # past date
            ("D1", SAT, "10:00"),           # weekend
            ("D1", TUE, "17:00"),           # after closing
            ("D1", TUE, "10:15"),           # not on a slot boundary
            ("D1", MON, "10:00"),           # earlier today
            ("D1", "2027-03-01", "10:00"),  # beyond booking window
        ]
        for doctor, day, slot in bad:
            with self.subTest(doctor=doctor, day=day, slot=slot):
                with self.assertRaises(store.BookingError):
                    store.book(doctor, day, slot, "Asha", "9876543210", now=NOW)
        with self.assertRaises(store.BookingError):
            store.book("D1", TUE, "10:00", "Asha", "123", now=NOW)  # short phone

    def test_reschedule_and_cancel(self):
        a = store.book("D1", TUE, "10:00", "Asha", "9876543210", now=NOW)
        store.book("D1", TUE, "11:00", "Ravi", "9123456780", now=NOW)
        with self.assertRaises(store.BookingError):
            store.reschedule(a["booking_id"], TUE, "11:00", now=NOW)  # taken
        moved = store.reschedule(a["booking_id"], TUE, "10:00", now=NOW)  # own slot is ok
        self.assertEqual(moved["time"], "10:00")
        store.cancel(a["booking_id"].lower())
        self.assertEqual(store.find_bookings("9876543210"), [])
        with self.assertRaises(store.BookingError):
            store.cancel(a["booking_id"])


if __name__ == "__main__":
    unittest.main()
