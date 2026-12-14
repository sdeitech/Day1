"""Booking REST API: create drafts, confirm, track, modify, cancel."""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_current_user, get_idempotency_key
from app.models import BookingStatus, User
from app.providers.faults import load_fault_plan
from app.providers.mock_provider import MockProviderGateway
from app.schemas import (
    BookingDetailOut,
    BookingOut,
    CancelRequest,
    ChangeAddressRequest,
    ConfirmBookingRequest,
    ConfirmationCard,
    CreateDoctorBookingRequest,
    CreateFlowerBookingRequest,
    DoctorOut,
    FlowerProductOut,
    ReconcileResultOut,
    RescheduleRequest,
)
from app.services import booking_service, chat_service

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/bookings", tags=["bookings"])
catalogue = APIRouter(prefix="/api/catalogue", tags=["catalogue"])


# --------------------------------------------------------------------- catalogue
@catalogue.get("/flowers", response_model=list[FlowerProductOut],
               summary="MOCK flower catalogue (TEST PROVIDER)")
def list_flowers(
    flower_type: str | None = Query(default=None, max_length=48),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[FlowerProductOut]:
    gateway = MockProviderGateway(db)
    return [FlowerProductOut.model_validate(p) for p in gateway.list_flower_products(flower_type, 50)]


@catalogue.get("/doctors", response_model=list[DoctorOut],
               summary="MOCK doctor directory (TEST PROVIDER)")
def list_doctors(
    specialization: str | None = Query(default=None, max_length=64),
    city: str | None = Query(default=None, max_length=64),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[DoctorOut]:
    gateway = MockProviderGateway(db)
    return [DoctorOut.model_validate(d) for d in gateway.list_doctors(specialization, city, 50)]


# ----------------------------------------------------------------------- create
@router.post("/flowers", response_model=ConfirmationCard, status_code=status.HTTP_201_CREATED,
             summary="Create a flower booking DRAFT and return its confirmation card")
def create_flower_booking(
    payload: CreateFlowerBookingRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ConfirmationCard:
    """Creates a booking in `pending_confirmation`. Nothing is placed yet."""
    booking = booking_service.create_flower_draft(
        db, user,
        sku=payload.sku,
        quantity=payload.quantity,
        recipient_name=payload.recipient_name,
        delivery_address=payload.delivery_address,
        delivery_date=payload.delivery_date,
        city=payload.city,
        note=payload.note,
        conversation_id=payload.conversation_id,
        fault=load_fault_plan(db, user.id),
    )
    return chat_service.build_confirmation_card(booking)


@router.post("/appointments", response_model=ConfirmationCard, status_code=status.HTTP_201_CREATED,
             summary="Create an appointment DRAFT and return its confirmation card")
def create_doctor_booking(
    payload: CreateDoctorBookingRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ConfirmationCard:
    """Administrative scheduling only - this endpoint gives no medical advice."""
    booking = booking_service.create_doctor_draft(
        db, user,
        doctor_code=payload.doctor_code,
        appointment_date=payload.appointment_date,
        slot_time=payload.slot_time,
        patient_name=payload.patient_name,
        reason=payload.reason,
        conversation_id=payload.conversation_id,
        fault=load_fault_plan(db, user.id),
    )
    return chat_service.build_confirmation_card(booking)


# ---------------------------------------------------------------------- confirm
@router.post("/{booking_id}/confirm", response_model=BookingDetailOut,
             summary="Confirm a booking (Confirm button only)")
def confirm_booking(
    booking_id: int,
    payload: ConfirmBookingRequest,
    response: Response,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    idempotency_key: str = Depends(get_idempotency_key),
) -> BookingDetailOut:
    """Place the booking with the mock provider and verify the provider record.

    Requires the exact confirmation hash from the card plus an Idempotency-Key
    header. Returns 200 when confirmed, or 202 when the outcome could not be
    verified and the booking needs attention / reconciliation.
    """
    booking = booking_service.confirm_booking(
        db, user, booking_id, payload.confirmation_hash, idempotency_key,
        fault=load_fault_plan(db, user.id),
    )
    if booking.status != BookingStatus.CONFIRMED.value:
        response.status_code = status.HTTP_202_ACCEPTED
    return BookingDetailOut.model_validate(booking)


# ------------------------------------------------------------------------ read
@router.get("", response_model=list[BookingOut], summary="List my bookings")
def list_bookings(
    status_filter: str | None = Query(default=None, alias="status", max_length=32),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[BookingOut]:
    rows = booking_service.list_user_bookings(db, user, status_filter)
    return [BookingOut.model_validate(b) for b in rows]


@router.get("/{booking_id}", response_model=BookingDetailOut,
            summary="Track one booking, with its full event trail")
def track_booking(
    booking_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> BookingDetailOut:
    booking = booking_service.get_user_booking(db, user, booking_id)
    return BookingDetailOut.model_validate(booking)


@router.get("/{booking_id}/card", response_model=ConfirmationCard,
            summary="Re-read the current confirmation card for a booking")
def booking_card(
    booking_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ConfirmationCard:
    booking = booking_service.get_user_booking(db, user, booking_id)
    booking_service.refresh_confirmation_hash(db, booking)
    db.commit()
    db.refresh(booking)
    return chat_service.build_confirmation_card(booking)


# -------------------------------------------------------------------- mutations
@router.post("/{booking_id}/cancel", response_model=BookingDetailOut, summary="Cancel a booking")
def cancel_booking(
    booking_id: int,
    payload: CancelRequest | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> BookingDetailOut:
    booking = booking_service.cancel_booking(
        db, user, booking_id,
        reason=(payload.reason if payload else None),
        fault=load_fault_plan(db, user.id),
    )
    return BookingDetailOut.model_validate(booking)


@router.patch("/{booking_id}/address", response_model=BookingDetailOut,
              summary="Change a flower delivery address")
def change_address(
    booking_id: int,
    payload: ChangeAddressRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> BookingDetailOut:
    booking = booking_service.change_delivery_address(
        db, user, booking_id, payload.delivery_address, fault=load_fault_plan(db, user.id)
    )
    return BookingDetailOut.model_validate(booking)


@router.patch("/{booking_id}/reschedule", response_model=BookingDetailOut,
              summary="Reschedule a doctor appointment")
def reschedule(
    booking_id: int,
    payload: RescheduleRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> BookingDetailOut:
    booking = booking_service.reschedule_appointment(
        db, user, booking_id, payload.appointment_date, payload.slot_time,
        fault=load_fault_plan(db, user.id),
    )
    return BookingDetailOut.model_validate(booking)


# --------------------------------------------------------------- reconciliation
@router.post("/reconcile", response_model=ReconcileResultOut,
             summary="Reconcile my unverified bookings with the provider")
def reconcile(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ReconcileResultOut:
    return ReconcileResultOut(**booking_service.reconcile_pending(db, user))
