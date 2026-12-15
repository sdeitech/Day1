"""Output validator preventing false claims of unverified execution or secret leakage."""

from __future__ import annotations

import re

from app.core.exceptions import GuardrailViolationError
from app.models.execution import ExecutionRecord
from app.models.task import TaskStatus

SUCCESS_CLAIM_RE = re.compile(r"\b(appointment|booking|order)\s+(is\s+)?(confirmed|booked|placed|created\s+successfully)\b", re.I)
SECRET_LEAK_RE = re.compile(r"\bAIza[0-9A-Za-z_-]{20,}\b")


class OutputValidator:
    """Validates outgoing agent responses against verified execution state."""

    @staticmethod
    def validate(execution: ExecutionRecord, response_text: str) -> str:
        if SECRET_LEAK_RE.search(response_text):
            raise GuardrailViolationError("Blocked output: sensitive credential pattern detected.")

        if SUCCESS_CLAIM_RE.search(response_text):
            if execution.intent in {"clinic_appointment_booking", "clinic_reschedule"}:
                verified = any(
                    t.tool == "verify_appointment"
                    and t.status == TaskStatus.COMPLETED
                    and isinstance(t.result, dict)
                    and t.result.get("verified") is True
                    for t in execution.tasks
                )
                rescheduled = any(
                    t.tool == "reschedule_appointment" and t.status == TaskStatus.COMPLETED
                    for t in execution.tasks
                )
                if not (verified or rescheduled):
                    raise GuardrailViolationError("Output guardrail blocked unverified appointment confirmation claim.")

            if execution.intent == "florist_ordering":
                verified = any(
                    t.tool == "verify_order"
                    and t.status == TaskStatus.COMPLETED
                    and isinstance(t.result, dict)
                    and t.result.get("verified") is True
                    for t in execution.tasks
                )
                if not verified:
                    raise GuardrailViolationError("Output guardrail blocked unverified order confirmation claim.")

        return response_text
