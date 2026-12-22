"""Cross-domain tools: task-state tracking, confirmation, cancellation, lookup."""
from __future__ import annotations

import logging
from typing import Callable

from backend.bookings.services import clinic_service, florist_service
from guardrails.tool_guard import check_confirmation_allowed
from guardrails.verification import verify_booking
from utils.errors import ProviderError, VerificationError

from .base import ToolContext, ToolSpec, obj
from .schemas import BookingStatusInput, TokenInput, UpdateTaskStateInput

logger = logging.getLogger(__name__)

# kind -> (confirm, fetch, cancel)
PROVIDERS: dict[str, tuple[Callable[[str], dict], Callable[[str], dict], Callable[[str], dict]]] = {
    "clinic_appointment": (clinic_service.confirm_appointment, clinic_service.get_appointment,
                           clinic_service.cancel_appointment),
    "florist_order": (florist_service.confirm_order, florist_service.get_order,
                      florist_service.cancel_order),
    "class_booking": (florist_service.confirm_order, florist_service.get_order,
                      florist_service.cancel_order),
}


def update_task_state(ctx: ToolContext, inp: UpdateTaskStateInput) -> dict:
    ctx.state.task = inp.model_dump()
    return {"ok": True, "recorded": True}


def _fetch_for_verification(fetch: Callable[[str], dict], reference: str) -> dict:
    last: Exception | None = None
    for _ in range(2):
        try:
            return fetch(reference)
        except ProviderError as exc:  # includes transient outages
            last = exc
    raise last  # type: ignore[misc]


def confirm_booking(ctx: ToolContext, inp: TokenInput) -> dict:
    pending = check_confirmation_allowed(ctx.state, inp.confirmation_token)
    confirm, fetch, cancel = PROVIDERS[pending.kind]

    confirmed = confirm(pending.provider_reference)

    # ---- execution verification: re-read the booking and compare with what was approved
    try:
        stored = _fetch_for_verification(fetch, pending.provider_reference)
    except ProviderError as exc:
        logger.warning("verification lookup failed for %s: %s", pending.provider_reference, exc)
        ctx.record("verification_skipped", reference=pending.provider_reference,
                   reason=str(exc))
        ctx.state.mark_completed(inp.confirmation_token, confirmed, verified=False)
        return {"ok": True, "verified": False, "booking": confirmed,
                "note": "The provider confirmed the booking but the follow-up verification "
                        "lookup failed. Give the user the reference and tell them a "
                        "confirmation message will follow."}

    result = verify_booking(pending.kind, pending.summary, stored)
    if not result.ok:
        ctx.record("verification_failed", reference=pending.provider_reference,
                   mismatches=result.mismatches)
        try:
            cancel(pending.provider_reference)  # compensating action
        except ProviderError:
            logger.exception("compensating cancel failed for %s", pending.provider_reference)
        ctx.state.drop_pending(inp.confirmation_token)
        raise VerificationError(
            "The booking record did not match the approved details, so it was cancelled. "
            "Nothing is booked. Prepare the booking again.",
            details={"mismatches": result.mismatches})

    ctx.record("verification_passed", reference=stored["reference"])
    ctx.state.mark_completed(inp.confirmation_token, stored, verified=True)
    return {"ok": True, "verified": True, "booking": stored}


def cancel_pending_booking(ctx: ToolContext, inp: TokenInput) -> dict:
    pending = ctx.state.get_pending(inp.confirmation_token)
    if pending is None:
        return {"ok": True, "note": "Nothing to cancel for that token (already confirmed, "
                                    "cancelled or unknown)."}
    _, _, cancel = PROVIDERS[pending.kind]
    released = cancel(pending.provider_reference)
    ctx.state.drop_pending(inp.confirmation_token)
    return {"ok": True, "released_hold": released["reference"], "status": released["status"]}


def get_booking_status(ctx: ToolContext, inp: BookingStatusInput) -> dict:
    ref = inp.reference.upper()
    fetch = clinic_service.get_appointment if ref.startswith("APT-") else florist_service.get_order
    booking = fetch(ref)
    if ref in ctx.state.known_references():
        return {"ok": True, "booking": booking}
    # Privacy guardrail: bookings from other conversations only expose their status.
    return {"ok": True, "booking": {"reference": booking["reference"], "type": booking["type"],
                                    "status": booking["status"]},
            "note": "Full details are only shown for bookings made in this conversation."}


_TOKEN_SCHEMA = obj({"confirmation_token": {"type": "string"}}, ["confirmation_token"])

SPECS = [
    ToolSpec(
        name="update_task_state",
        description=(
            "Record your current understanding of the user's goal: the intent, which "
            "required details you have, which are still missing, and your next step. Call "
            "it when the intent becomes clear and whenever collected details change; it can "
            "run in the same step as other tools. It does not talk to the user."),
        input_schema=obj({
            "intent": {"type": "string", "enum": ["clinic_appointment", "florist_order",
                                                  "class_booking", "unknown"]},
            "collected_fields": {"type": "array", "items": {"type": "string"},
                                 "description": "e.g. ['specialty=Dermatologist', 'date=2026-12-16']"},
            "missing_fields": {"type": "array", "items": {"type": "string"},
                               "description": "e.g. ['patient_phone', 'reason']"},
            "next_step": {"type": "string"},
        }, ["intent", "collected_fields", "missing_fields", "next_step"]),
        input_model=UpdateTaskStateInput, handler=update_task_state),
    ToolSpec(
        name="confirm_booking",
        description=(
            "Execute a prepared booking. Call ONLY after you showed the user the summary "
            "from a prepare_* tool and the user explicitly agreed in a later message. The "
            "booking is re-read from the provider and verified; give the user the returned "
            "reference exactly."),
        input_schema=_TOKEN_SCHEMA, input_model=TokenInput, handler=confirm_booking),
    ToolSpec(
        name="cancel_pending_booking",
        description=("Release a prepared (not yet confirmed) booking hold. Call when the user "
                     "declines, or wants to change details before you prepare a new one."),
        input_schema=_TOKEN_SCHEMA, input_model=TokenInput, handler=cancel_pending_booking),
    ToolSpec(
        name="get_booking_status",
        description=("Look up the current status of a booking by reference (APT-, FLR- or "
                     "CLS- followed by 6 characters). Call when the user asks about an "
                     "existing booking."),
        input_schema=obj({"reference": {"type": "string"}}, ["reference"]),
        input_model=BookingStatusInput, handler=get_booking_status),
]
