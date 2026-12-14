"""Booking lifecycle: draft -> explicit confirmation -> provider -> verification.

Safety rules enforced here:
  1. A booking row is only ever created in ``pending_confirmation``; it becomes
     ``confirmed`` solely through :func:`confirm_booking`, which is reachable
     only from the Confirm button endpoint.
  2. The Confirm call must present the exact confirmation hash of the details.
  3. Every approval carries an Idempotency-Key; replays return the first result.
  4. A booking is ``confirmed`` only after the provider record is read back and
     verified; otherwise it becomes ``needs_attention`` and is reconciled.
"""
from __future__ import annotations

import logging
import secrets
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.config import get_settings
from app.models import (
    Booking,
    BookingEvent,
    BookingItem,
    BookingStatus,
    IdempotencyRecord,
    MockDoctorProvider,
    MockFlowerProvider,
    User,
)
from app.providers.base import (
    ProviderOperationError,
    ProviderTimeout,
    ProviderVerificationError,
    Quote,
)
from app.providers.faults import FaultPlan, consume_fault
from app.providers.mock_provider import PROVIDER_NAME, MockProviderGateway
from app.services.confirmation import compute_confirmation_hash, confirmation_expiry
from app.services.errors import BookingError

logger = logging.getLogger(__name__)

CONFIRM_SCOPE = "booking_confirm"


# --------------------------------------------------------------------- helpers
def _reference() -> str:
    return f"BK-{secrets.token_hex(5).upper()}"


def _record_event(db: Session, booking: Booking, event_type: str, payload: dict[str, Any] | None = None) -> None:
    db.add(BookingEvent(booking_id=booking.id, event_type=event_type, payload=payload or {}))


def _items_payload(booking: Booking) -> list[dict[str, Any]]:
    return [
        {"sku": i.sku, "quantity": i.quantity, "unit_price": Decimal(i.unit_price)}
        for i in booking.items
    ]


def refresh_confirmation_hash(db: Session, booking: Booking) -> str:
    """Recompute and store the hash + expiry for the booking's current details."""
    digest = compute_confirmation_hash(
        user_id=booking.user_id,
        domain=booking.domain,
        details=dict(booking.details or {}),
        items=_items_payload(booking),
        total_amount=Decimal(booking.total_amount),
        currency=booking.currency,
    )
    booking.confirmation_hash = digest
    booking.confirmation_expires_at = confirmation_expiry()
    db.flush()
    return digest


def current_hash(booking: Booking) -> str:
    return compute_confirmation_hash(
        user_id=booking.user_id,
        domain=booking.domain,
        details=dict(booking.details or {}),
        items=_items_payload(booking),
        total_amount=Decimal(booking.total_amount),
        currency=booking.currency,
    )


def get_user_booking(db: Session, user: User, booking_id: int, for_update: bool = False) -> Booking:
    """Fetch a booking that belongs to ``user``, or raise 404.

    Ownership is part of the query, so one user can never reach another's rows.
    """
    stmt = select(Booking).where(Booking.id == booking_id, Booking.user_id == user.id)
    if for_update:
        stmt = stmt.with_for_update()
    booking = db.execute(stmt).scalar_one_or_none()
    if booking is None:
        raise BookingError("booking_not_found", "Booking not found", 404)
    return booking


def list_user_bookings(db: Session, user: User, status: str | None = None) -> list[Booking]:
    stmt = (
        select(Booking)
        .options(selectinload(Booking.items))
        .where(Booking.user_id == user.id)
        .order_by(Booking.created_at.desc())
    )
    if status:
        stmt = stmt.where(Booking.status == status)
    return list(db.execute(stmt).scalars().all())


# ----------------------------------------------------------------- draft build
def _attach_quote(db: Session, booking: Booking, quote: Quote) -> None:
    booking.items.clear()
    db.flush()
    booking.items.append(
        BookingItem(
            sku=quote.sku,
            description=quote.description,
            quantity=quote.quantity,
            unit_price=quote.unit_price,
            line_total=quote.total,
        )
    )
    booking.total_amount = quote.total
    booking.currency = quote.currency
    db.flush()


def create_flower_draft(
    db: Session,
    user: User,
    *,
    sku: str,
    quantity: int,
    recipient_name: str,
    delivery_address: str,
    delivery_date: date,
    city: str = "Bengaluru",
    note: str | None = None,
    conversation_id: int | None = None,
    fault: FaultPlan | None = None,
) -> Booking:
    """Create a flower booking in ``pending_confirmation``. Nothing is booked yet."""
    if delivery_date < datetime.now(timezone.utc).date():
        raise BookingError("invalid_delivery_date", "Delivery date cannot be in the past", 422)

    gateway = MockProviderGateway(db, fault)
    try:
        quote = gateway.quote_flowers(sku, quantity)
    except ProviderOperationError as exc:
        raise BookingError("unknown_product", str(exc), 422) from exc

    product = db.query(MockFlowerProvider).filter(MockFlowerProvider.sku == sku).one()
    if product.stock < quantity:
        raise BookingError(
            "insufficient_stock",
            f"TEST PROVIDER has only {product.stock} stems of {product.display_name} left",
            409,
        )

    booking = Booking(
        reference=_reference(),
        user_id=user.id,
        conversation_id=conversation_id,
        domain="flower",
        status=BookingStatus.PENDING_CONFIRMATION.value,
        provider_name=PROVIDER_NAME,
        details={
            "sku": sku,
            "product_name": product.display_name,
            "flower_type": product.flower_type,
            "quantity": quantity,
            "recipient_name": recipient_name,
            "delivery_address": delivery_address,
            "delivery_date": delivery_date.isoformat(),
            "city": city,
            "note": note,
        },
    )
    db.add(booking)
    db.flush()
    _attach_quote(db, booking, quote)
    refresh_confirmation_hash(db, booking)
    _record_event(db, booking, "draft_created", {"total": str(booking.total_amount)})
    db.commit()
    db.refresh(booking)
    return booking


def create_doctor_draft(
    db: Session,
    user: User,
    *,
    doctor_code: str,
    appointment_date: date,
    slot_time: str,
    patient_name: str,
    reason: str | None = None,
    conversation_id: int | None = None,
    fault: FaultPlan | None = None,
) -> Booking:
    """Create an appointment booking in ``pending_confirmation``.

    Administrative only - this never produces clinical advice of any kind.
    """
    if appointment_date < datetime.now(timezone.utc).date():
        raise BookingError("invalid_appointment_date", "Appointment date cannot be in the past", 422)

    gateway = MockProviderGateway(db, fault)
    try:
        quote = gateway.quote_doctor(doctor_code)
    except ProviderOperationError as exc:
        raise BookingError("unknown_doctor", str(exc), 422) from exc

    doctor = db.query(MockDoctorProvider).filter(MockDoctorProvider.code == doctor_code).one()
    if slot_time not in (doctor.slot_times or []):
        raise BookingError(
            "slot_unavailable",
            f"{doctor.full_name} has no {slot_time} slot. Available: {', '.join(doctor.slot_times or [])}",
            409,
        )
    clash = (
        db.query(Booking)
        .filter(
            Booking.user_id == user.id,
            Booking.domain == "doctor",
            Booking.status.in_(
                [BookingStatus.CONFIRMED.value, BookingStatus.CONFIRMING.value]
            ),
            Booking.details["doctor_code"].astext == doctor_code,
            Booking.details["appointment_date"].astext == appointment_date.isoformat(),
            Booking.details["slot_time"].astext == slot_time,
        )
        .first()
    )
    if clash:
        raise BookingError("slot_already_booked", "You already hold this slot", 409)

    booking = Booking(
        reference=_reference(),
        user_id=user.id,
        conversation_id=conversation_id,
        domain="doctor",
        status=BookingStatus.PENDING_CONFIRMATION.value,
        provider_name=PROVIDER_NAME,
        details={
            "doctor_code": doctor_code,
            "doctor_name": doctor.full_name,
            "specialization": doctor.specialization,
            "clinic": doctor.clinic,
            "city": doctor.city,
            "appointment_date": appointment_date.isoformat(),
            "slot_time": slot_time,
            "patient_name": patient_name,
            "reason": reason,
        },
    )
    db.add(booking)
    db.flush()
    _attach_quote(db, booking, quote)
    refresh_confirmation_hash(db, booking)
    _record_event(db, booking, "draft_created", {"total": str(booking.total_amount)})
    db.commit()
    db.refresh(booking)
    return booking


def _requote(db: Session, booking: Booking, fault: FaultPlan | None) -> Quote:
    gateway = MockProviderGateway(db, fault)
    if booking.domain == "flower":
        return gateway.quote_flowers(
            booking.details["sku"], int(booking.details["quantity"]), requote=True
        )
    return gateway.quote_doctor(booking.details["doctor_code"], requote=True)


# -------------------------------------------------------------- confirmation
def _fingerprint(booking_id: int, confirmation_hash: str) -> str:
    return sha256(f"{booking_id}:{confirmation_hash}".encode()).hexdigest()


def confirm_booking(
    db: Session,
    user: User,
    booking_id: int,
    confirmation_hash: str,
    idempotency_key: str,
    fault: FaultPlan | None = None,
) -> Booking:
    """Approve and place a booking. Only ever called by the Confirm button.

    Raises :class:`BookingError` with code ``price_changed`` (409) when the
    provider quote moved, carrying a fresh confirmation card the user must
    click again.
    """
    booking = get_user_booking(db, user, booking_id, for_update=True)
    fingerprint = _fingerprint(booking.id, confirmation_hash)

    # --- 1. Idempotent replay ------------------------------------------------
    existing = (
        db.query(IdempotencyRecord)
        .filter(IdempotencyRecord.key == idempotency_key, IdempotencyRecord.scope == CONFIRM_SCOPE)
        .one_or_none()
    )
    if existing:
        if existing.user_id != user.id or existing.request_fingerprint != fingerprint:
            raise BookingError(
                "idempotency_key_reuse",
                "This Idempotency-Key was already used for a different approval",
                409,
            )
        _record_event(db, booking, "confirm_replayed", {"idempotency_key": idempotency_key})
        db.commit()
        db.refresh(booking)
        return booking

    # --- 2. State guards -----------------------------------------------------
    if booking.status == BookingStatus.CONFIRMED.value:
        return booking
    if booking.status in (BookingStatus.CANCELLED.value, BookingStatus.FAILED.value):
        raise BookingError(
            "booking_not_confirmable",
            f"Booking is {booking.status} and cannot be confirmed",
            409,
        )
    if booking.status == BookingStatus.CONFIRMING.value:
        raise BookingError(
            "confirmation_in_progress",
            "This booking is already being placed with the provider",
            409,
        )

    # --- 3. Hash must match the card the user clicked ------------------------
    if current_hash(booking) != confirmation_hash:
        raise BookingError(
            "confirmation_hash_mismatch",
            "Booking details changed since the confirmation card was shown. "
            "Please review the updated card and confirm again.",
            409,
            {"expected_hash": current_hash(booking)},
        )

    # --- 4. Card must not be stale -------------------------------------------
    expires = booking.confirmation_expires_at
    if expires is not None:
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=timezone.utc)
        if expires < datetime.now(timezone.utc):
            refresh_confirmation_hash(db, booking)
            db.commit()
            raise BookingError(
                "confirmation_expired",
                "The confirmation card expired. Please confirm the refreshed card.",
                409,
                {"new_hash": booking.confirmation_hash},
            )

    # --- 5. Re-price; any change needs a brand new confirmation --------------
    try:
        quote = _requote(db, booking, fault)
    except ProviderOperationError as exc:
        raise BookingError("provider_unavailable", str(exc), 502) from exc

    if quote.total != Decimal(booking.total_amount):
        old_total = Decimal(booking.total_amount)
        _attach_quote(db, booking, quote)
        new_hash = refresh_confirmation_hash(db, booking)
        booking.status = BookingStatus.PENDING_CONFIRMATION.value
        _record_event(
            db, booking, "price_changed",
            {"old_total": str(old_total), "new_total": str(quote.total)},
        )
        if fault:
            consume_fault(db, user.id, fault)
        db.commit()
        db.refresh(booking)
        raise BookingError(
            "price_changed",
            f"The price changed from {old_total} to {quote.total} {booking.currency}. "
            "Please review and confirm the new total.",
            409,
            {
                "booking_id": booking.id,
                "old_total": str(old_total),
                "new_total": str(quote.total),
                "new_confirmation_hash": new_hash,
            },
        )

    # --- 6. Claim the key, then talk to the provider -------------------------
    booking.status = BookingStatus.CONFIRMING.value
    booking.idempotency_key = idempotency_key
    db.add(
        IdempotencyRecord(
            key=idempotency_key,
            scope=CONFIRM_SCOPE,
            user_id=user.id,
            request_fingerprint=fingerprint,
            response={"booking_id": booking.id},
        )
    )
    _record_event(db, booking, "confirm_requested", {"idempotency_key": idempotency_key})
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise BookingError(
            "idempotency_conflict", "Concurrent approval detected for this key", 409
        ) from exc
    db.refresh(booking)

    gateway = MockProviderGateway(db, fault)
    payload = {**booking.details, "reference": booking.reference, "currency": booking.currency}

    try:
        record = gateway.create_booking(
            domain=booking.domain,
            idempotency_key=idempotency_key,
            amount=Decimal(booking.total_amount),
            payload=payload,
            booking_id=booking.id,
        )
    except ProviderTimeout as exc:
        # Never blind-retry: ask the provider whether our key already exists.
        logger.warning("Provider timeout for booking=%s: %s", booking.reference, exc)
        _record_event(db, booking, "provider_timeout", {"committed_hint": exc.committed_hint})
        found = gateway.find_by_idempotency_key(idempotency_key)
        if found is None:
            booking.status = BookingStatus.NEEDS_ATTENTION.value
            booking.needs_attention_reason = (
                "Provider timed out and no matching record was found yet. Reconciliation in progress."
            )
            _record_event(db, booking, "needs_attention", {"reason": booking.needs_attention_reason})
            if fault:
                consume_fault(db, user.id, fault)
            db.commit()
            db.refresh(booking)
            return booking
        record = found
        _record_event(db, booking, "reconciled_inline", {"external_ref": record.external_ref})

    booking.provider_ref = record.external_ref

    # --- 7. Read back and verify before claiming success ---------------------
    try:
        gateway.verify_booking(
            record.external_ref, Decimal(booking.total_amount), booking.id, booking.domain
        )
    except ProviderVerificationError as exc:
        booking.status = BookingStatus.NEEDS_ATTENTION.value
        booking.needs_attention_reason = f"Could not verify provider record: {exc}"
        _record_event(db, booking, "verification_failed", {"error": str(exc)})
        if fault:
            consume_fault(db, user.id, fault)
        db.commit()
        db.refresh(booking)
        return booking

    booking.status = BookingStatus.CONFIRMED.value
    booking.provider_verified_at = datetime.now(timezone.utc)
    booking.needs_attention_reason = None
    booking.payment_token = MockProviderGateway.issue_fake_payment_token()
    if booking.domain == "flower":
        product = (
            db.query(MockFlowerProvider)
            .filter(MockFlowerProvider.sku == booking.details["sku"])
            .with_for_update()
            .one()
        )
        product.stock = max(0, product.stock - int(booking.details["quantity"]))
    _record_event(
        db, booking, "confirmed",
        {"external_ref": record.external_ref, "total": str(booking.total_amount)},
    )
    if fault:
        consume_fault(db, user.id, fault)
    db.commit()
    db.refresh(booking)
    logger.info("Booking %s confirmed with %s ref=%s", booking.reference, PROVIDER_NAME, record.external_ref)
    return booking


# ----------------------------------------------------------------- mutations
def cancel_booking(
    db: Session, user: User, booking_id: int, reason: str | None = None, fault: FaultPlan | None = None
) -> Booking:
    booking = get_user_booking(db, user, booking_id, for_update=True)
    if booking.status == BookingStatus.CANCELLED.value:
        return booking
    if booking.status == BookingStatus.FAILED.value:
        raise BookingError("booking_not_cancellable", "Booking already failed", 409)

    if booking.provider_ref:
        gateway = MockProviderGateway(db, fault)
        try:
            gateway.cancel_booking(booking.provider_ref, booking.domain, booking.id)
        except ProviderOperationError as exc:
            _record_event(db, booking, "cancel_failed", {"error": str(exc)})
            booking.needs_attention_reason = f"Cancellation rejected by provider: {exc}"
            if fault:
                consume_fault(db, user.id, fault)
            db.commit()
            raise BookingError("cancel_failed", str(exc), 502, {"booking_id": booking.id}) from exc
        except ProviderTimeout as exc:
            booking.status = BookingStatus.NEEDS_ATTENTION.value
            booking.needs_attention_reason = f"Cancellation outcome unknown: {exc}"
            _record_event(db, booking, "cancel_timeout", {"error": str(exc)})
            if fault:
                consume_fault(db, user.id, fault)
            db.commit()
            db.refresh(booking)
            return booking

    booking.status = BookingStatus.CANCELLED.value
    booking.needs_attention_reason = None
    _record_event(db, booking, "cancelled", {"reason": reason})
    if fault:
        consume_fault(db, user.id, fault)
    db.commit()
    db.refresh(booking)
    return booking


def change_delivery_address(
    db: Session, user: User, booking_id: int, address: str, fault: FaultPlan | None = None
) -> Booking:
    booking = get_user_booking(db, user, booking_id, for_update=True)
    if booking.domain != "flower":
        raise BookingError("wrong_domain", "Only flower deliveries have an address", 422)
    if booking.status in (BookingStatus.CANCELLED.value, BookingStatus.FAILED.value):
        raise BookingError("booking_not_editable", f"Booking is {booking.status}", 409)

    old = booking.details.get("delivery_address")
    if booking.provider_ref:
        gateway = MockProviderGateway(db, fault)
        try:
            gateway.update_delivery_address(booking.provider_ref, address, booking.id)
        except ProviderOperationError as exc:
            _record_event(db, booking, "address_change_failed", {"error": str(exc)})
            if fault:
                consume_fault(db, user.id, fault)
            db.commit()
            raise BookingError("address_change_failed", str(exc), 502) from exc

    details = dict(booking.details)
    details["delivery_address"] = address
    booking.details = details
    refresh_confirmation_hash(db, booking)
    _record_event(db, booking, "address_changed", {"old": old, "new": address})
    if fault:
        consume_fault(db, user.id, fault)
    db.commit()
    db.refresh(booking)
    return booking


def reschedule_appointment(
    db: Session,
    user: User,
    booking_id: int,
    appointment_date: date,
    slot_time: str,
    fault: FaultPlan | None = None,
) -> Booking:
    booking = get_user_booking(db, user, booking_id, for_update=True)
    if booking.domain != "doctor":
        raise BookingError("wrong_domain", "Only appointments can be rescheduled", 422)
    if booking.status in (BookingStatus.CANCELLED.value, BookingStatus.FAILED.value):
        raise BookingError("booking_not_editable", f"Booking is {booking.status}", 409)
    if appointment_date < datetime.now(timezone.utc).date():
        raise BookingError("invalid_appointment_date", "Appointment date cannot be in the past", 422)

    doctor = (
        db.query(MockDoctorProvider)
        .filter(MockDoctorProvider.code == booking.details["doctor_code"])
        .one()
    )
    if slot_time not in (doctor.slot_times or []):
        raise BookingError(
            "slot_unavailable",
            f"{doctor.full_name} has no {slot_time} slot. Available: {', '.join(doctor.slot_times or [])}",
            409,
        )

    old = {
        "appointment_date": booking.details.get("appointment_date"),
        "slot_time": booking.details.get("slot_time"),
    }
    if booking.provider_ref:
        gateway = MockProviderGateway(db, fault)
        try:
            gateway.reschedule_appointment(
                booking.provider_ref, appointment_date.isoformat(), slot_time, booking.id
            )
        except ProviderOperationError as exc:
            _record_event(db, booking, "reschedule_failed", {"error": str(exc)})
            if fault:
                consume_fault(db, user.id, fault)
            db.commit()
            raise BookingError("reschedule_failed", str(exc), 502) from exc

    details = dict(booking.details)
    details["appointment_date"] = appointment_date.isoformat()
    details["slot_time"] = slot_time
    booking.details = details
    refresh_confirmation_hash(db, booking)
    _record_event(db, booking, "rescheduled", {"old": old, "new": {
        "appointment_date": appointment_date.isoformat(), "slot_time": slot_time}})
    if fault:
        consume_fault(db, user.id, fault)
    db.commit()
    db.refresh(booking)
    return booking


# -------------------------------------------------------------- reconciliation
def reconcile_booking(db: Session, booking: Booking) -> dict[str, Any]:
    """Resolve an unverified booking by asking the provider, never by retrying.

    Returns a short report describing what happened.
    """
    settings = get_settings()
    gateway = MockProviderGateway(db, None)
    report: dict[str, Any] = {
        "booking_id": booking.id,
        "reference": booking.reference,
        "previous_status": booking.status,
    }
    if not booking.idempotency_key:
        booking.status = BookingStatus.FAILED.value
        booking.needs_attention_reason = "No approval key recorded; nothing was placed."
        _record_event(db, booking, "reconcile_failed", {"reason": "missing idempotency key"})
        db.commit()
        report["outcome"] = "failed"
        return report

    record = gateway.find_by_idempotency_key(booking.idempotency_key)
    if record is None:
        created = booking.updated_at or booking.created_at
        if created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        age = datetime.now(timezone.utc) - created
        if age >= timedelta(seconds=settings.reconcile_grace_seconds):
            booking.status = BookingStatus.FAILED.value
            booking.needs_attention_reason = (
                "Provider never recorded this booking. Nothing was placed, nothing was charged."
            )
            _record_event(db, booking, "reconcile_resolved_not_created", {})
            db.commit()
            report["outcome"] = "failed_not_created"
        else:
            report["outcome"] = "still_pending"
        return report

    booking.provider_ref = record.external_ref
    if record.status == "cancelled":
        booking.status = BookingStatus.CANCELLED.value
        booking.needs_attention_reason = None
        _record_event(db, booking, "reconcile_resolved_cancelled", {"external_ref": record.external_ref})
        db.commit()
        report["outcome"] = "cancelled"
        return report

    try:
        gateway.verify_booking(
            record.external_ref, Decimal(booking.total_amount), booking.id, booking.domain
        )
    except ProviderVerificationError as exc:
        booking.status = BookingStatus.NEEDS_ATTENTION.value
        booking.needs_attention_reason = f"Still unverifiable: {exc}"
        _record_event(db, booking, "reconcile_unverified", {"error": str(exc)})
        db.commit()
        report["outcome"] = "still_unverified"
        return report

    booking.status = BookingStatus.CONFIRMED.value
    booking.provider_verified_at = datetime.now(timezone.utc)
    booking.needs_attention_reason = None
    if not booking.payment_token:
        booking.payment_token = MockProviderGateway.issue_fake_payment_token()
    _record_event(db, booking, "reconcile_resolved_confirmed", {"external_ref": record.external_ref})
    db.commit()
    report["outcome"] = "confirmed"
    return report


def reconcile_pending(db: Session, user: Optional[User] = None) -> dict[str, Any]:
    """Reconcile every booking whose outcome is unknown."""
    stmt = select(Booking).where(
        Booking.status.in_([BookingStatus.CONFIRMING.value, BookingStatus.NEEDS_ATTENTION.value])
    )
    if user is not None:
        stmt = stmt.where(Booking.user_id == user.id)
    bookings = list(db.execute(stmt).scalars().all())
    details = [reconcile_booking(db, b) for b in bookings]
    resolved = sum(1 for d in details if d.get("outcome") in
                   ("confirmed", "cancelled", "failed", "failed_not_created"))
    return {
        "checked": len(bookings),
        "resolved": resolved,
        "still_pending": len(bookings) - resolved,
        "details": details,
    }
