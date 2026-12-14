import os
import tempfile
import unittest

from db import BookingStore


class TestBookingStore(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmp_dir.name, "test_booking.db")
        self.store = BookingStore(db_path=self.db_path)

    def tearDown(self) -> None:
        self.tmp_dir.cleanup()

    # --- Clinic Tests ---

    def test_check_clinic_slots_valid_and_invalid_date(self) -> None:
        res = self.store.check_clinic_slots("2026-12-12")
        self.assertTrue(res["success"])
        self.assertEqual(res["available_slots"], ["10:00 AM", "02:00 PM", "04:30 PM"])

        bad = self.store.check_clinic_slots("12-12-2026")
        self.assertFalse(bad["success"])
        self.assertIn("YYYY-MM-DD", bad["error"])

    def test_book_and_prevent_double_booking(self) -> None:
        booked = self.store.book_clinic_appointment(
            patient_name="Alice",
            date="2026-12-12",
            time="10:00 AM",
            reason="Annual checkup",
        )
        self.assertTrue(booked["success"])
        self.assertEqual(booked["booking"]["patient_name"], "Alice")

        # Slot should no longer be available
        slots_after = self.store.check_clinic_slots("2026-12-12")
        self.assertNotIn("10:00 AM", slots_after["available_slots"])

        # Second booking for same slot should fail
        duplicate = self.store.book_clinic_appointment(
            patient_name="Bob",
            date="2026-12-12",
            time="10:00 AM",
            reason="Follow-up",
        )
        self.assertFalse(duplicate["success"])

    def test_cancel_clinic_appointment_restores_slot(self) -> None:
        booked = self.store.book_clinic_appointment(
            patient_name="Alice",
            date="2026-12-13",
            time="09:30 AM",
            reason="Consultation",
        )
        appt_id = booked["booking"]["id"]

        cancelled = self.store.cancel_clinic_appointment(appt_id)
        self.assertTrue(cancelled["success"])

        slots = self.store.check_clinic_slots("2026-12-13")
        self.assertIn("09:30 AM", slots["available_slots"])

    # --- Flower Shop Tests ---

    def test_list_and_order_flowers(self) -> None:
        catalog = self.store.list_flowers()
        self.assertTrue(catalog["success"])
        self.assertEqual(len(catalog["inventory"]), 3)

        order = self.store.place_flower_order(
            customer_name="Charlie",
            item_name="Red Roses",
            quantity=3,
            delivery_date="2026-12-14",
        )
        self.assertTrue(order["success"])
        self.assertEqual(order["order"]["total_price"], 75.0)

        # Verify stock decreased from 15 to 12
        updated = {
            item["name"]: item["stock"]
            for item in self.store.list_flowers()["inventory"]
        }
        self.assertEqual(updated["red roses"], 12)

    def test_flower_order_validation_and_insufficient_stock(self) -> None:
        bad_qty = self.store.place_flower_order("Dana", "sunflowers", 0, "2026-12-14")
        self.assertFalse(bad_qty["success"])

        too_many = self.store.place_flower_order("Dana", "sunflowers", 999, "2026-12-14")
        self.assertFalse(too_many["success"])

        unknown = self.store.place_flower_order("Dana", "orchids", 1, "2026-12-14")
        self.assertFalse(unknown["success"])

    def test_cancel_flower_order_restores_stock(self) -> None:
        order = self.store.place_flower_order(
            customer_name="Eve",
            item_name="mixed lilies",
            quantity=2,
            delivery_date="2026-12-15",
        )
        order_id = order["order"]["order_id"]

        cancelled = self.store.cancel_flower_order(order_id)
        self.assertTrue(cancelled["success"])

        updated = {
            item["name"]: item["stock"]
            for item in self.store.list_flowers()["inventory"]
        }
        self.assertEqual(updated["mixed lilies"], 8)


if __name__ == "__main__":
    unittest.main()
