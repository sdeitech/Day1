"""Task Decomposition Engine converting intent & entities into a dependency DAG."""

from __future__ import annotations

from typing import Any

from app.models.execution import ExecutionPlan
from app.models.task import TaskSpec


class TaskDecomposer:
    """Decomposes high-level business intents into deterministic DAG tasks."""

    @staticmethod
    def decompose(intent: str, entities: dict[str, Any], user_id: str) -> ExecutionPlan:
        if intent == "clinic_appointment_booking":
            tasks = [
                TaskSpec(
                    task_id="T1",
                    name="find_doctors",
                    description=f"Find doctors specializing in {entities.get('specialization', '')}.",
                    tool="find_doctors",
                    input={"specialization": entities.get("specialization", "")},
                    dependencies=[],
                ),
                TaskSpec(
                    task_id="T2",
                    name="check_doctor_availability",
                    description="Check whether the matched doctor works on the requested date.",
                    tool="check_doctor_availability",
                    input={"date": entities.get("date", "")},
                    dependencies=["T1"],
                ),
                TaskSpec(
                    task_id="T3",
                    name="get_available_slots",
                    description="Fetch open appointment slots matching time preference.",
                    tool="get_available_slots",
                    input={
                        "date": entities.get("date", ""),
                        "time_preference": entities.get("time_preference"),
                    },
                    dependencies=["T1", "T2"],
                ),
                TaskSpec(
                    task_id="T4",
                    name="book_appointment",
                    description="Book the selected appointment slot after explicit user confirmation.",
                    tool="book_appointment",
                    input={
                        "user_id": user_id,
                        "patient_name": entities.get("patient_name", ""),
                        "contact": entities.get("contact", ""),
                        "date": entities.get("date", ""),
                        "appointment_type": entities.get("appointment_type", "in-person"),
                    },
                    dependencies=["T3"],
                    requires_confirmation=True,
                ),
                TaskSpec(
                    task_id="T5",
                    name="verify_appointment",
                    description="Verify the booked appointment exists and is confirmed.",
                    tool="verify_appointment",
                    input={"user_id": user_id},
                    dependencies=["T4"],
                ),
            ]
            return ExecutionPlan(intent=intent, entities=entities, tasks=tasks)

        if intent == "clinic_cancel":
            tasks = [
                TaskSpec(
                    task_id="T1",
                    name="cancel_appointment",
                    description=f"Cancel appointment {entities.get('appointment_id', '')}.",
                    tool="cancel_appointment",
                    input={"appointment_id": entities.get("appointment_id", ""), "user_id": user_id},
                    dependencies=[],
                    requires_confirmation=True,
                )
            ]
            return ExecutionPlan(intent=intent, entities=entities, tasks=tasks)

        if intent == "clinic_reschedule":
            tasks = [
                TaskSpec(
                    task_id="T1",
                    name="verify_existing_appointment",
                    description="Look up the existing appointment to confirm ownership and doctor.",
                    tool="verify_appointment",
                    input={"appointment_id": entities.get("appointment_id", ""), "user_id": user_id},
                    dependencies=[],
                ),
                TaskSpec(
                    task_id="T2",
                    name="get_available_slots",
                    description="Verify the requested new slot is open.",
                    tool="get_available_slots",
                    input={"date": entities.get("new_date", "")},
                    dependencies=["T1"],
                ),
                TaskSpec(
                    task_id="T3",
                    name="reschedule_appointment",
                    description="Reschedule appointment after explicit confirmation.",
                    tool="reschedule_appointment",
                    input={
                        "appointment_id": entities.get("appointment_id", ""),
                        "user_id": user_id,
                        "new_date": entities.get("new_date", ""),
                        "new_slot": entities.get("new_slot", ""),
                    },
                    dependencies=["T2"],
                    requires_confirmation=True,
                ),
            ]
            return ExecutionPlan(intent=intent, entities=entities, tasks=tasks)

        if intent == "florist_ordering":
            # T1 -> T2 and T3 run in parallel (T3 has no dependencies), converging at T4.
            tasks = [
                TaskSpec(
                    task_id="T1",
                    name="search_flowers",
                    description=f"Search catalog for {entities.get('flower_type', '')}.",
                    tool="search_flowers",
                    input={"query": entities.get("flower_type", "")},
                    dependencies=[],
                ),
                TaskSpec(
                    task_id="T2",
                    name="check_inventory",
                    description="Verify sufficient stock for requested quantity.",
                    tool="check_inventory",
                    input={"quantity": entities.get("quantity", 1)},
                    dependencies=["T1"],
                ),
                TaskSpec(
                    task_id="T3",
                    name="check_delivery_availability",
                    description="Verify delivery zone and date.",
                    tool="check_delivery_availability",
                    input={
                        "location": entities.get("delivery_location", ""),
                        "delivery_date": entities.get("delivery_date", ""),
                    },
                    dependencies=[],
                ),
                TaskSpec(
                    task_id="T4",
                    name="calculate_order_total",
                    description="Deterministically calculate subtotal, fees, tax, and grand total.",
                    tool="calculate_order_total",
                    input={
                        "quantity": entities.get("quantity", 1),
                        "bouquet_preference": entities.get("bouquet_preference", "classic wrap"),
                    },
                    dependencies=["T1", "T2", "T3"],
                ),
                TaskSpec(
                    task_id="T5",
                    name="create_order",
                    description="Create florist order after explicit user confirmation.",
                    tool="create_order",
                    input={
                        "user_id": user_id,
                        "customer_name": entities.get("customer_name", ""),
                        "customer_contact": entities.get("customer_contact", ""),
                        "recipient_name": entities.get("recipient_name") or entities.get("customer_name", ""),
                        "bouquet_preference": entities.get("bouquet_preference", "classic wrap"),
                        "quantity": entities.get("quantity", 1),
                        "delivery_date": entities.get("delivery_date", ""),
                        "delivery_location": entities.get("delivery_location", ""),
                    },
                    dependencies=["T4"],
                    requires_confirmation=True,
                ),
                TaskSpec(
                    task_id="T6",
                    name="verify_order",
                    description="Verify the order was recorded and confirmed.",
                    tool="verify_order",
                    input={"user_id": user_id},
                    dependencies=["T5"],
                ),
            ]
            return ExecutionPlan(intent=intent, entities=entities, tasks=tasks)

        if intent == "florist_cancel":
            tasks = [
                TaskSpec(
                    task_id="T1",
                    name="cancel_order",
                    description=f"Cancel florist order {entities.get('order_id', '')}.",
                    tool="cancel_order",
                    input={"order_id": entities.get("order_id", ""), "user_id": user_id},
                    dependencies=[],
                    requires_confirmation=True,
                )
            ]
            return ExecutionPlan(intent=intent, entities=entities, tasks=tasks)

        return ExecutionPlan(intent=intent, entities=entities, tasks=[])
