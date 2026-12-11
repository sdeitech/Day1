"""Runs tool calls: input validation, human approval for sensitive actions, retries, error shaping.

Every outcome becomes a `tool_result` the model can reason about. Errors are returned with
is_error=True and a machine-readable code, so Claude can recover (re-fetch slots, pick another
bouquet, ask the user for a missing detail) instead of the loop crashing.
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass, field
from typing import Any, Callable

from ..services import Services, ServiceError, TransientServiceError
from .definitions import TOOLS_BY_NAME, ToolSpec, describe_action

log = logging.getLogger(__name__)

try:
    import jsonschema  # optional; falls back to a required-keys check
except ImportError:  # pragma: no cover
    jsonschema = None


@dataclass
class ApprovalRequest:
    tool_name: str
    summary: str
    arguments: dict[str, Any]
    context: dict[str, Any] = field(default_factory=dict)  # e.g. the cart being checked out


@dataclass
class ApprovalDecision:
    approved: bool
    note: str | None = None  # optional reason / instruction from the user, passed back to the model


Approver = Callable[[ApprovalRequest], ApprovalDecision]


@dataclass
class ToolOutcome:
    content: str
    is_error: bool = False
    attempts: int = 1
    approved: bool | None = None


def _json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, default=str, separators=(",", ":"))


def _error(code: str, message: str, **extra: Any) -> str:
    return _json({"error": {"code": code, "message": message, **extra}})


class ToolExecutor:
    def __init__(self, services: Services, user_id: str, approver: Approver,
                 max_retries: int = 3, retry_base_delay: float = 0.5, sleep: Callable[[float], None] = time.sleep):
        self.services = services
        self.user_id = user_id
        self.approver = approver
        self.max_retries = max(1, max_retries)
        self.retry_base_delay = retry_base_delay
        self._sleep = sleep

    # -------------------------------------------------------------- validation
    @staticmethod
    def validate(spec: ToolSpec, args: Any) -> str | None:
        if not isinstance(args, dict):
            return "Tool input must be a JSON object."
        if jsonschema is not None:
            try:
                jsonschema.validate(args, spec.input_schema)
            except jsonschema.ValidationError as exc:
                path = "/".join(str(p) for p in exc.absolute_path)
                return f"{exc.message}" + (f" (at {path})" if path else "")
            return None
        missing = [k for k in spec.input_schema.get("required", []) if k not in args]
        return f"Missing required fields: {missing}" if missing else None

    def needs_approval(self, name: str) -> bool:
        spec = TOOLS_BY_NAME.get(name)
        return bool(spec and spec.requires_approval)

    # -------------------------------------------------------------- execution
    def run(self, name: str, args: Any) -> ToolOutcome:
        spec = TOOLS_BY_NAME.get(name)
        if spec is None:
            return ToolOutcome(_error("unknown_tool", f"No tool named '{name}'."), is_error=True)

        problem = self.validate(spec, args)
        if problem:
            return ToolOutcome(_error("invalid_input", problem), is_error=True)

        approved: bool | None = None
        if spec.requires_approval:
            decision = self.approver(self._approval_request(spec, args))
            approved = decision.approved
            if not decision.approved:
                msg = "The user declined this action. Do not retry it unless they ask; offer alternatives."
                return ToolOutcome(_error("user_declined", msg, user_note=decision.note), is_error=True,
                                   approved=False)

        return self._call_with_retry(spec, args, approved)

    def _approval_request(self, spec: ToolSpec, args: dict[str, Any]) -> ApprovalRequest:
        context: dict[str, Any] = {}
        if spec.name == "checkout_order":
            try:
                context["cart"] = self.services.flourish.get_cart_details(self.user_id)
            except ServiceError:
                pass
        summary = describe_action(spec, args)
        try:  # prefer names and times over IDs on the approval card
            summary = self._readable_summary(spec.name, args) or summary
        except Exception:
            pass
        return ApprovalRequest(spec.name, summary, args, context)

    def _readable_summary(self, name: str, args: dict[str, Any]) -> str | None:
        clinic = self.services.clinic
        patient = args.get("patient") or {}
        if name == "book_appointment":
            text = f"{clinic.describe_slot(args['slot_id'])}\nPatient: {patient.get('name')} ({patient.get('phone')})"
            return text + (f"\nReason: {args['reason']}" if args.get("reason") else "")
        if name in ("reschedule_appointment", "cancel_appointment"):
            appt = clinic.get_appointment_details(self.user_id, args["appointment_id"])["appointments"][0]
            current = f"{appt['doctor']['name']} at {appt['clinic']['name']}, {appt['display_time']}"
            if name == "cancel_appointment":
                return f"Cancel: {current}" + (f"\nReason: {args['reason']}" if args.get("reason") else "")
            return f"From: {current}\nTo: {clinic.describe_slot(args['new_slot_id'])}"
        return None

    def _call_with_retry(self, spec: ToolSpec, args: dict[str, Any], approved: bool | None) -> ToolOutcome:
        last: Exception | None = None
        for attempt in range(1, self.max_retries + 1):
            try:
                result = spec.handler(self.services, self.user_id, args)
                return ToolOutcome(_json(result), attempts=attempt, approved=approved)
            except TransientServiceError as exc:
                last = exc
                log.warning("%s transient failure (attempt %d/%d): %s", spec.name, attempt, self.max_retries, exc)
                if attempt < self.max_retries:
                    self._sleep(self.retry_base_delay * (2 ** (attempt - 1)))
            except ServiceError as exc:
                return ToolOutcome(_error(exc.code, str(exc), **({"details": exc.details} if exc.details else {})),
                                   is_error=True, attempts=attempt, approved=approved)
            except Exception as exc:  # a bug in a handler must not kill the conversation
                log.exception("Unexpected error in tool %s", spec.name)
                return ToolOutcome(_error("internal_error", f"{type(exc).__name__}: {exc}"), is_error=True,
                                   attempts=attempt, approved=approved)
        return ToolOutcome(
            _error("service_unavailable",
                   f"{spec.name} failed after {self.max_retries} attempts ({last}). Tell the user the service is "
                   "temporarily unavailable and offer to try again shortly; continue with any independent tasks."),
            is_error=True, attempts=self.max_retries, approved=approved,
        )
