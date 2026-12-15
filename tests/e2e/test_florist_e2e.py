"""End-to-End Florist Ordering scenarios."""

from __future__ import annotations

import asyncio
import unittest
from datetime import date, timedelta

from app.main import build_application
from app.models.execution import ExecutionStatus


class TestFloristE2E(unittest.TestCase):
    def test_complete_bouquet_order_and_cancellation(self) -> None:
        app = build_application()
        tom = (date.today() + timedelta(days=1)).isoformat()
        r1 = asyncio.run(
            app.orchestrator.chat(
                session_id="f1",
                user_id="u1",
                message=f"Customer name Rahul, contact 9876543210. Order 2 Red Roses luxury box to Koramangala on {tom}.",
            )
        )
        self.assertEqual(r1.status, ExecutionStatus.WAITING_FOR_APPROVAL)
        self.assertIn("Total Rs.363.5", r1.response_text)

        done = asyncio.run(app.orchestrator.chat(session_id="f1", user_id="u1", message="confirm"))
        self.assertEqual(done.status, ExecutionStatus.COMPLETED)
        ord_id = done.tasks[-1].result["order"]["order_id"]
        self.assertEqual(app.florist_repo.products["FLW-ROSE-RED"]["stock"], 48)

        # Cancel restores inventory
        canc = asyncio.run(app.orchestrator.chat(session_id="f1b", user_id="u1", message=f"Cancel order {ord_id}"))
        canc_done = asyncio.run(app.orchestrator.confirm(canc.execution_id, "u1"))
        self.assertEqual(canc_done.status, ExecutionStatus.COMPLETED)
        self.assertEqual(app.florist_repo.products["FLW-ROSE-RED"]["stock"], 50)

    def test_missing_flower_preference_and_quantity_change(self) -> None:
        app = build_application()
        tom = (date.today() + timedelta(days=1)).isoformat()
        r1 = asyncio.run(app.orchestrator.chat(session_id="f2", user_id="u1", message="I need a bouquet."))
        self.assertEqual(r1.status, ExecutionStatus.WAITING_FOR_USER)

        r2 = asyncio.run(
            app.orchestrator.chat(
                session_id="f2",
                user_id="u1",
                message=f"Red roses classic wrap quantity 2 deliver to Indiranagar on {tom}, customer name Ananya, contact 9876500011",
            )
        )
        self.assertEqual(r2.status, ExecutionStatus.WAITING_FOR_APPROVAL)
        # Change quantity to 4
        r3 = asyncio.run(app.orchestrator.chat(session_id="f2", user_id="u1", message="Change quantity 4"))
        self.assertEqual(r3.status, ExecutionStatus.WAITING_FOR_APPROVAL)
        self.assertIn("4x Red Roses", r3.response_text)

        # Reject order
        r4 = asyncio.run(app.orchestrator.chat(session_id="f2", user_id="u1", message="reject"))
        self.assertEqual(r4.status, ExecutionStatus.CANCELLED)
        self.assertEqual(len(app.florist_repo.orders), 0)

    def test_unavailable_product_insufficient_stock_and_invalid_delivery(self) -> None:
        app = build_application()
        tom = (date.today() + timedelta(days=1)).isoformat()
        yesterday = (date.today() - timedelta(days=1)).isoformat()

        # Unavailable product (stock 0) offers alternatives
        r_out = asyncio.run(
            app.orchestrator.chat(
                session_id="f3",
                user_id="u1",
                message=f"Customer name Dev, contact 9876500012. Order 2 Purple Orchids luxury box to Koramangala on {tom}.",
            )
        )
        self.assertEqual(r_out.status, ExecutionStatus.FAILED)
        self.assertIn("Available alternatives", r_out.response_text)

        # Insufficient inventory
        r_low = asyncio.run(
            app.orchestrator.chat(
                session_id="f4",
                user_id="u1",
                message=f"Customer name Dev, contact 9876500012. Order 99 Mixed Tulips classic wrap to Koramangala on {tom}.",
            )
        )
        self.assertEqual(r_low.status, ExecutionStatus.FAILED)
        self.assertIn("Insufficient stock", r_low.response_text)

        # Invalid past delivery date
        r_past = asyncio.run(
            app.orchestrator.chat(
                session_id="f5",
                user_id="u1",
                message=f"Customer name Dev, contact 9876500012. Order 1 Red Roses classic wrap to Koramangala on {yesterday}.",
            )
        )
        self.assertEqual(r_past.status, ExecutionStatus.FAILED)
        self.assertIn("past", r_past.response_text.lower())

        # Unserviceable location
        r_loc = asyncio.run(
            app.orchestrator.chat(
                session_id="f6",
                user_id="u1",
                message=f"Customer name Dev, contact 9876500012. Order 1 Red Roses classic wrap to Atlantis on {tom}.",
            )
        )
        self.assertEqual(r_loc.status, ExecutionStatus.FAILED)
        self.assertIn("Delivery not available", r_loc.response_text)

    def test_order_timeout_then_verify_prevents_duplicate_order(self) -> None:
        app = build_application()
        tom = (date.today() + timedelta(days=1)).isoformat()
        create_tool = app.registry.get("create_order")
        orig_run = create_tool.run

        async def timeout_after_write(args):
            await orig_run(args)
            await asyncio.sleep(0.05)

        create_tool.metadata = type(create_tool.metadata)(**{**create_tool.metadata.__dict__, "timeout_seconds": 0.01})
        create_tool.run = timeout_after_write  # type: ignore[method-assign]

        r1 = asyncio.run(
            app.orchestrator.chat(
                session_id="f7",
                user_id="u1",
                message=f"Customer name Dev, contact 9876500012. Order 2 Red Roses classic wrap to Koramangala on {tom}.",
            )
        )
        done = asyncio.run(app.orchestrator.confirm(r1.execution_id, "u1"))
        self.assertEqual(done.status, ExecutionStatus.COMPLETED)
        self.assertEqual(len(app.florist_repo.orders), 1)
        self.assertEqual(app.florist_repo.products["FLW-ROSE-RED"]["stock"], 48)
