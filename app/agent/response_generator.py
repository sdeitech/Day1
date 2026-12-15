"""Grounded response generator anchored strictly to verified tool outputs."""

from __future__ import annotations

from app.models.execution import ExecutionRecord
from app.models.task import TaskStatus


class ResponseGenerator:
    """Builds concise, verifiable natural-language responses from execution state."""

    @staticmethod
    def build_approval_prompt(execution: ExecutionRecord) -> str:
        by_id = {t.task_id: t for t in execution.tasks}

        if execution.intent == "clinic_appointment_booking":
            t1 = by_id.get("T1")
            t3 = by_id.get("T3")
            t4 = by_id.get("T4")
            doc = (t1.result or {}).get("doctors", [{}])[0] if t1 and t1.result else {}
            slots = (t3.result or {}).get("slots", []) if t3 and t3.result else []
            chosen_slot = (t4.input or {}).get("slot") or (slots[0] if slots else "N/A")
            return (
                f"Found {doc.get('name', 'Doctor')} ({doc.get('specialization', '')}) in {doc.get('clinic_room', '')}, "
                f"fee Rs.{doc.get('consultation_fee', '')}. Available slots: {', '.join(slots)}. "
                f"Please confirm to book slot {chosen_slot} on {(t4.input or {}).get('date', '')} "
                f"for {(t4.input or {}).get('patient_name', '')}."
            )

        if execution.intent == "clinic_cancel":
            t1 = by_id.get("T1")
            apt_id = (t1.input or {}).get("appointment_id", "") if t1 else ""
            return f"Please confirm that you want to cancel appointment {apt_id}."

        if execution.intent == "clinic_reschedule":
            t3 = by_id.get("T3")
            inp = t3.input if t3 else {}
            return (
                f"Please confirm rescheduling appointment {inp.get('appointment_id', '')} "
                f"to {inp.get('new_date', '')} at {inp.get('new_slot', '')}."
            )

        if execution.intent == "florist_ordering":
            t1 = by_id.get("T1")
            t4 = by_id.get("T4")
            t5 = by_id.get("T5")
            prod = (t1.result or {}).get("products", [{}])[0] if t1 and t1.result else {}
            pricing = t4.result or {} if t4 else {}
            inp = t5.input if t5 else {}
            return (
                f"Order summary: {inp.get('quantity', '')}x {prod.get('name', '')} ({inp.get('bouquet_preference', '')}) "
                f"to {inp.get('delivery_location', '')} on {inp.get('delivery_date', '')}. "
                f"Subtotal Rs.{pricing.get('subtotal', 0)}, Bouquet fee Rs.{pricing.get('bouquet_surcharge', 0)}, "
                f"Delivery Rs.{pricing.get('delivery_fee', 0)}, Tax Rs.{pricing.get('tax', 0)} → "
                f"Total Rs.{pricing.get('total_amount', 0)}. Please confirm to place the order."
            )

        if execution.intent == "florist_cancel":
            t1 = by_id.get("T1")
            ord_id = (t1.input or {}).get("order_id", "") if t1 else ""
            return f"Please confirm that you want to cancel order {ord_id}."

        return "Please confirm to proceed with this action."

    @staticmethod
    def build_final_response(execution: ExecutionRecord) -> str:
        by_id = {t.task_id: t for t in execution.tasks}

        # Check failures first
        failed = [t for t in execution.tasks if t.status == TaskStatus.FAILED]
        if failed:
            first_err = failed[0].error or "Operation could not be completed."
            # Surface alternatives when inventory is insufficient
            if execution.intent == "florist_ordering":
                t2 = by_id.get("T2")
                if t2 and isinstance(t2.result, dict) and not t2.result.get("sufficient", True):
                    alts = t2.result.get("alternatives", [])
                    if alts:
                        alt_str = ", ".join(f"{a['name']} (stock: {a['stock']}, Rs.{a['unit_price']})" for a in alts)
                        return f"{first_err} Available alternatives: {alt_str}."
            return f"Unable to complete request: {first_err}"

        if execution.intent == "clinic_appointment_booking":
            t5 = by_id.get("T5")
            if t5 and t5.status == TaskStatus.COMPLETED and isinstance(t5.result, dict) and t5.result.get("verified"):
                appt = t5.result["appointment"]
                return (
                    f"Appointment confirmed and verified! ID: {appt['appointment_id']} with "
                    f"{appt['doctor_name']} on {appt['date']} at {appt['slot']} ({appt['clinic_room']})."
                )
            return "Appointment could not be verified. Please check your booking status."

        if execution.intent == "clinic_cancel":
            t1 = by_id.get("T1")
            if t1 and t1.status == TaskStatus.COMPLETED and t1.result:
                return f"Appointment {t1.result['appointment_id']} has been cancelled."

        if execution.intent == "clinic_reschedule":
            t3 = by_id.get("T3")
            if t3 and t3.status == TaskStatus.COMPLETED and t3.result:
                return (
                    f"Appointment {t3.result['appointment_id']} has been rescheduled to "
                    f"{t3.result['date']} at {t3.result['slot']}."
                )

        if execution.intent == "florist_ordering":
            t6 = by_id.get("T6")
            if t6 and t6.status == TaskStatus.COMPLETED and isinstance(t6.result, dict) and t6.result.get("verified"):
                ord_data = t6.result["order"]
                return (
                    f"Order confirmed and verified! Order ID: {ord_data['order_id']} for "
                    f"{ord_data['quantity']}x {ord_data['product_name']} ({ord_data['bouquet_preference']}), "
                    f"delivery on {ord_data['delivery_date']} to {ord_data['delivery_location']}. "
                    f"Total: Rs.{ord_data['total_amount']}."
                )
            return "Order could not be verified."

        if execution.intent == "florist_cancel":
            t1 = by_id.get("T1")
            if t1 and t1.status == TaskStatus.COMPLETED and t1.result:
                return f"Order {t1.result['order_id']} has been cancelled."

        return "Execution completed."
