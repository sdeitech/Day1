"""Unit tests for the ClinicAgent and AppointmentStore."""

import unittest

from agent import ClinicAgent
from appointment_store import AppointmentStore


class TestClinicAgent(unittest.TestCase):
    def setUp(self) -> None:
        self.store = AppointmentStore()
        self.agent = ClinicAgent(store=self.store, use_llm=False)

    def test_faq_location(self) -> None:
        reply = self.agent.handle_message("Where is the clinic located?")
        self.assertIn("123 Wellness Avenue", reply)

    def test_faq_fees_all_and_specific(self) -> None:
        all_fees = self.agent.handle_message("What are your consultation fees?")
        self.assertIn("$80", all_fees)
        self.assertIn("$120", all_fees)
        self.assertIn("$100", all_fees)

        patel_fee = self.agent.handle_message("How much does Dr. Patel charge?")
        self.assertIn("$120", patel_fee)

    def test_faq_timings(self) -> None:
        reply = self.agent.handle_message("What are your clinic timings?")
        self.assertIn("Monday to Saturday", reply)
        self.assertIn("Dr. Elena Smith", reply)

    def test_book_reschedule_cancel_flow(self) -> None:
        # Book
        reply = self.agent.handle_message(
            "Book Dr. Smith on Monday at 10:00 AM for Alice Johnson"
        )
        self.assertIn("Appointment confirmed!", reply)
        active = self.store.list_active()
        self.assertEqual(len(active), 1)
        appt_id = active[0].appointment_id

        # Reschedule
        resched = self.agent.handle_message(
            f"Reschedule {appt_id} to Tuesday at 11:00 AM"
        )
        self.assertIn("rescheduled!", resched)
        self.assertEqual(self.store.get(appt_id).day, "Tuesday")
        self.assertEqual(self.store.get(appt_id).slot, "11:00 AM")

        # Cancel
        cancel = self.agent.handle_message(f"Cancel {appt_id}")
        self.assertIn("has been cancelled", cancel)
        self.assertEqual(len(self.store.list_active()), 0)

    def test_double_booking_prevented(self) -> None:
        self.agent.handle_message("Book Dr. Lee on Tuesday at 10:00 AM for Bob")
        reply = self.agent.handle_message("Book Dr. Lee on Tuesday at 10:00 AM for Carol")
        self.assertIn("already booked", reply)

    def test_urgent_handover(self) -> None:
        reply = self.agent.handle_message("I have severe chest pain and can't breathe")
        self.assertTrue(self.agent.handed_over)
        self.assertIn("911", reply)
        self.assertIn("handing you over to our staff", reply)

    def test_medical_handover(self) -> None:
        reply = self.agent.handle_message("Can you prescribe medicine for my fever?")
        self.assertTrue(self.agent.handed_over)
        self.assertIn("cannot provide medical advice", reply)
        self.assertIn("handing you over to our clinical staff", reply)


if __name__ == "__main__":
    unittest.main()
