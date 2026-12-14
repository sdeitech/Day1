"""Test Tools: provider fault simulation and mock-provider introspection.

These endpoints exist because the whole system is a TEST SYSTEM. They only ever
affect the calling user's own simulated provider behaviour.
"""
from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_current_user
from app.models import Booking, ProviderRecord, ProviderTransaction, User
from app.providers.faults import SCENARIO_LABELS, load_fault_plan, set_fault
from app.schemas import FaultSettingOut, FaultSettingRequest

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/test-tools", tags=["test-tools"])


@router.get("/scenarios", summary="List the provider fault scenarios")
def scenarios() -> dict[str, Any]:
    return {
        "test_system": True,
        "provider_name": "TEST PROVIDER",
        "scenarios": [{"value": k, "label": v} for k, v in SCENARIO_LABELS.items()],
    }


@router.get("/fault", response_model=FaultSettingOut, summary="My current fault simulation")
def get_fault(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> FaultSettingOut:
    plan = load_fault_plan(db, user.id)
    return FaultSettingOut(scenario=plan.scenario, domain=plan.domain, one_shot=plan.one_shot)


@router.put("/fault", response_model=FaultSettingOut, summary="Arm a provider fault scenario")
def put_fault(
    payload: FaultSettingRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> FaultSettingOut:
    try:
        plan = set_fault(db, user.id, payload.scenario, payload.domain, payload.one_shot)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    db.commit()
    logger.info("Fault scenario '%s' armed for user_id=%s", payload.scenario, user.id)
    return FaultSettingOut(scenario=plan.scenario, domain=plan.domain, one_shot=plan.one_shot)


@router.get("/provider-records/{booking_id}", summary="Inspect the mock provider's own record")
def provider_record(
    booking_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict[str, Any]:
    """Shows what the simulated vendor holds, so verification can be audited."""
    booking = db.execute(
        select(Booking).where(Booking.id == booking_id, Booking.user_id == user.id)
    ).scalar_one_or_none()
    if booking is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Booking not found")

    record = None
    if booking.idempotency_key:
        record = db.execute(
            select(ProviderRecord).where(
                ProviderRecord.idempotency_key == booking.idempotency_key
            )
        ).scalar_one_or_none()
    transactions = db.execute(
        select(ProviderTransaction)
        .where(ProviderTransaction.booking_id == booking.id)
        .order_by(ProviderTransaction.id)
    ).scalars().all()

    return {
        "booking_reference": booking.reference,
        "booking_status": booking.status,
        "provider_record": None if record is None else {
            "external_ref": record.external_ref,
            "status": record.status,
            "amount": str(record.amount),
            "currency": record.currency,
            "payload": record.payload,
        },
        "transactions": [
            {
                "operation": t.operation,
                "status": t.status,
                "error": t.error,
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
            for t in transactions
        ],
    }
