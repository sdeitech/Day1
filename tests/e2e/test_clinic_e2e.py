"""End-to-End Clinic Appointment Booking scenarios."""

from __future__ import annotations

import asyncio
import unittest
from datetime import date, timedelta

from app.main import build_application
from app.models.execution import ExecutionStatus


def _next_weekday(target_weekday: int = 2) -> str:
    d = date.today() + timedelta(days=1)
    while d.weekday() != target_weekday:
        d += timedelta(days=1)
    return d.isoformat()


def _next_sunday() -> str:
    return _next_weekday(6)


class TestClinicE2E(unittest.TestCase):
    def test_complete_appointment_and_verification(self) -> None:
        app = build_application()
        d_str = _next_weekday(2)
        rec = asyncio.run(
            app.orchestrator.chat(
                session_id="c1",
                user_id="p1",
                message=f"My name is Priya Nair, phone 9876543210. Book a dermatologist appointment on {d_str} afternoon.",
            )
        )
        self.assertEqual(rec.status, ExecutionStatus.WAITING_FOR_APPROVAL)
        done = asyncio.run(app.orchestrator.chat(session_id="c1", user_id="p1", message="yes"))
        self.assertEqual(done.status, ExecutionStatus.COMPLETED)
        self.assertIn("confirmed and verified", done.response_text.lower())

    def test_missing_patient_info_multi_turn(self) -> None:
        app = build_application()
        d_str = _next_weekday(2)
        r1 = asyncio.run(
            app.orchestrator.chat(session_id="c2", user_id="p1", message=f"Book a dermatologist on {d_str} afternoon.")
        )
        self.assertEqual(r1.status, ExecutionStatus.WAITING_FOR_USER)
        r2 = asyncio.run(
            app.orchestrator.chat(session_id="c2", user_id="p1", message="My name is Amit Kumar, phone 9876500001")
        )
        self.assertEqual(r2.status, ExecutionStatus.WAITING_FOR_APPROVAL)

    def test_unavailable_doctor_and_no_available_slots(self) -> None:
        app = build_application()
        d_str = _next_weekday(2)
        r_doc = asyncio.run(
            app.orchestrator.chat(
                session_id="c3",
                user_id="p1",
                message=f"My name is Amit, phone 9876500001. Book a neurologist appointment on {d_str} afternoon.",
            )
        )
        # Unsupported specialization isn't extracted so it asks for specialization rather than inventing one
        self.assertEqual(r_doc.status, ExecutionStatus.WAITING_FOR_USER)

        sun = _next_sunday()
        r_sun = asyncio.run(
            app.orchestrator.chat(
                session_id="c4",
                user_id="p1",
                message=f"My name is Amit, phone 9876500001. Book a dermatologist appointment on {sun} afternoon.",
            )
        )
        self.assertEqual(r_sun.status, ExecutionStatus.FAILED)
        self.assertIn("unavailable", r_sun.response_text.lower())

    def test_user_changes_preferred_date_and_rejects_appointment(self) -> None:
        app = build_application()
        d1 = _next_weekday(1)
        d2 = _next_weekday(3)
        r1 = asyncio.run(
            app.orchestrator.chat(
                session_id="c5",
                user_id="p1",
                message=f"My name is Meera, phone 9876500002. Book a dermatologist on {d1} afternoon.",
            )
        )
        self.assertEqual(r1.status, ExecutionStatus.WAITING_FOR_APPROVAL)

        # User changes date
        r2 = asyncio.run(app.orchestrator.chat(session_id="c5", user_id="p1", message=f"Change date to {d2} afternoon"))
        self.assertEqual(r2.status, ExecutionStatus.WAITING_FOR_APPROVAL)
        self.assertIn(d2, r2.response_text)

        # User rejects
        r3 = asyncio.run(app.orchestrator.chat(session_id="c5", user_id="p1", message="no"))
        self.assertEqual(r3.status, ExecutionStatus.CANCELLED)
        self.assertEqual(len(app.clinic_repo.appointments), 0)

    def test_duplicate_booking_prevention_and_timeout_then_verify_recovery(self) -> None:
        app = build_application()
        d_str = _next_weekday(2)
        book_tool = app.registry.get("book_appointment")
        orig_run = book_tool.run

        async def timeout_after_write(args):
            # Simulate booking persisting remotely right before network timeout
            await orig_run(args)
            await asyncio.sleep(0.05)
            raise TimeoutError("Simulated gateway timeout")

        book_tool.metadata = type(book_tool.metadata)(
            **{**book_tool.metadata.__dict__, "timeout_seconds": 0.01}
        )
        book_tool.run = timeout_after_write  # type: ignore[method-assign]

        r1 = asyncio.run(
            app.orchestrator.chat(
                session_id="c6",
                user_id="p1",
                message=f"My name is Rohan, phone 9876500003. Book a dermatologist on {d_str} afternoon.",
            )
        )
        done = asyncio.run(app.orchestrator.confirm(r1.execution_id, "p1"))
        self.assertEqual(done.status, ExecutionStatus.COMPLETED)
        # Exactly 1 appointment created despite timeout recovery
        self.assertEqual(len(app.clinic_repo.appointments), 1)

    def test_cancel_and_reschedule_appointment(self) -> None:
        app = build_application()
        d1 = _next_weekday(2)
        d2 = _next_weekday(4)
        r1 = asyncio.run(
            app.orchestrator.chat(
                session_id="c7",
                user_id="p1",
                message=f"My name is Sara, phone 9876500004. Book a dermatologist on {d1} afternoon.",
            )
        )
        done = asyncio.run(app.orchestrator.confirm(r1.execution_id, "p1"))
        apt_id = done.tasks[-1].result["appointment"]["appointment_id"]

        resched = asyncio.run(
            app.orchestrator.chat(
                session_id="c8", user_id="p1", message=f"Reschedule appointment {apt_id} to {d2} 15:30"
            )
        )
        self.assertEqual(resched.status, ExecutionStatus.WAITING_FOR_APPROVAL)
        resched_done = asyncio.run(app.orchestrator.confirm(resched.execution_id, "p1"))
        self.assertEqual(resched_done.status, ExecutionStatus.COMPLETED)
        self.assertIn(d2, resched_done.response_text)

        canc = asyncio.run(app.orchestrator.chat(session_id="c9", user_id="p1", message=f"Cancel appointment {apt_id}"))
        self.assertEqual(canc.status, ExecutionStatus.WAITING_FOR_APPROVAL)
        canc_done = asyncio.run(app.orchestrator.confirm(canc.execution_id, "p1"))
        self.assertEqual(canc_done.status, ExecutionStatus.COMPLETED)
        self.assertEqual(app.clinic_repo.appointments[apt_id]["status"], "cancelled")
