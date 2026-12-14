"""MOCK provider gateway - simulates an external booking vendor.

The gateway writes to ``provider_records`` using its OWN database session, so
the vendor's state is committed independently of our booking transaction. That
is what makes "timeout after commit" realistic: the vendor keeps the booking
even though our side never received the answer.

TEST PROVIDER ONLY: nothing is delivered, no clinician is contacted, no money
moves.
"""
from __future__ import annotations

import logging
import secrets
import time
import uuid
from decimal import Decimal
from typing import Any, Optional

from sqlalchemy.orm import Session

from app import db as db_module
from app.config import get_settings
from app.models import MockDoctorProvider, MockFlowerProvider, ProviderRecord, ProviderTransaction
from app.providers.base import (
    ProviderOperationError,
    ProviderRecordDTO,
    ProviderTimeout,
    ProviderVerificationError,
    Quote,
)
from app.providers.faults import FaultPlan

logger = logging.getLogger(__name__)

PROVIDER_NAME = "TEST PROVIDER"


class MockProviderGateway:
    """Adapter over the fictional flower / doctor vendors."""

    def __init__(self, db: Session, fault: Optional[FaultPlan] = None) -> None:
        self.db = db  # application session, used for catalogue reads + audit
        self.fault = fault or FaultPlan()
        self.settings = get_settings()

    # ------------------------------------------------------------- utilities
    def _sleep(self) -> None:
        if self.settings.provider_latency_ms:
            time.sleep(self.settings.provider_latency_ms / 1000.0)

    def _vendor_session(self) -> Session:
        """A session on the vendor's own connection (committed separately)."""
        return db_module.SessionLocal()

    def _audit(
        self,
        operation: str,
        domain: str,
        status: str,
        request: dict[str, Any],
        response: dict[str, Any] | None = None,
        booking_id: int | None = None,
        idempotency_key: str | None = None,
        error: str | None = None,
    ) -> None:
        self.db.add(
            ProviderTransaction(
                booking_id=booking_id,
                provider_name=PROVIDER_NAME,
                domain=domain,
                operation=operation,
                idempotency_key=idempotency_key,
                status=status,
                request=request,
                response=response or {},
                error=error,
            )
        )
        self.db.flush()

    # ------------------------------------------------------------- catalogue
    def list_flower_products(self, flower_type: str | None = None, limit: int = 6) -> list[MockFlowerProvider]:
        q = self.db.query(MockFlowerProvider).filter(MockFlowerProvider.active.is_(True))
        if flower_type:
            q = q.filter(MockFlowerProvider.flower_type.ilike(flower_type))
        rows = q.order_by(MockFlowerProvider.unit_price).limit(limit).all()
        if not rows and flower_type:
            rows = (
                self.db.query(MockFlowerProvider)
                .filter(MockFlowerProvider.active.is_(True))
                .order_by(MockFlowerProvider.unit_price)
                .limit(limit)
                .all()
            )
        return rows

    def list_doctors(
        self, specialization: str | None = None, city: str | None = None, limit: int = 6
    ) -> list[MockDoctorProvider]:
        q = self.db.query(MockDoctorProvider).filter(MockDoctorProvider.active.is_(True))
        if specialization:
            q = q.filter(MockDoctorProvider.specialization.ilike(specialization))
        if city:
            q = q.filter(MockDoctorProvider.city.ilike(city))
        return q.order_by(MockDoctorProvider.consultation_fee).limit(limit).all()

    # ----------------------------------------------------------------- quote
    def quote_flowers(self, sku: str, quantity: int, requote: bool = False) -> Quote:
        """Price a flower order.

        ``requote=True`` marks the re-pricing done at confirmation time, which is
        where the price_change fault fires.
        """
        self._sleep()
        product = (
            self.db.query(MockFlowerProvider)
            .filter(MockFlowerProvider.sku == sku, MockFlowerProvider.active.is_(True))
            .one_or_none()
        )
        if not product:
            raise ProviderOperationError(f"Unknown flower SKU: {sku}")
        unit = Decimal(product.unit_price)
        if self.fault.applies_to("flower", "requote" if requote else "quote"):
            unit = (unit * Decimal("1.25")).quantize(Decimal("0.01"))
            # The vendor really did raise its price: persist it so every later
            # quote agrees, instead of appearing to flip back and forth.
            product.unit_price = unit
            self.db.flush()
            logger.info("Fault injection: flower price changed for sku=%s", sku)
        return Quote(
            sku=product.sku,
            description=f"{product.display_name} ({PROVIDER_NAME})",
            unit_price=unit,
            quantity=quantity,
            currency=product.currency,
            provider_name=PROVIDER_NAME,
        )

    def quote_doctor(self, doctor_code: str, requote: bool = False) -> Quote:
        self._sleep()
        doctor = (
            self.db.query(MockDoctorProvider)
            .filter(MockDoctorProvider.code == doctor_code, MockDoctorProvider.active.is_(True))
            .one_or_none()
        )
        if not doctor:
            raise ProviderOperationError(f"Unknown doctor code: {doctor_code}")
        fee = Decimal(doctor.consultation_fee)
        if self.fault.applies_to("doctor", "requote" if requote else "quote"):
            fee = (fee * Decimal("1.25")).quantize(Decimal("0.01"))
            doctor.consultation_fee = fee
            self.db.flush()
            logger.info("Fault injection: consultation fee changed for doctor=%s", doctor_code)
        return Quote(
            sku=doctor.code,
            description=f"Consultation with {doctor.full_name}, {doctor.specialization} ({PROVIDER_NAME})",
            unit_price=fee,
            quantity=1,
            currency=doctor.currency,
            provider_name=PROVIDER_NAME,
        )

    # ---------------------------------------------------------------- create
    def create_booking(
        self,
        *,
        domain: str,
        idempotency_key: str,
        amount: Decimal,
        payload: dict[str, Any],
        booking_id: int | None = None,
    ) -> ProviderRecordDTO:
        """Create a booking at the vendor. Idempotent on ``idempotency_key``."""
        self._sleep()
        request = {"domain": domain, "amount": str(amount), "payload": payload}

        existing = self.find_by_idempotency_key(idempotency_key)
        if existing:
            self._audit(
                "create", domain, "idempotent_replay", request,
                {"external_ref": existing.external_ref}, booking_id, idempotency_key,
            )
            return existing

        if self.fault.applies_to(domain, "create") and self.fault.scenario == "timeout_before_commit":
            self._audit(
                "create", domain, "timeout", request, {}, booking_id, idempotency_key,
                error="timeout before commit",
            )
            raise ProviderTimeout("Provider timed out before committing", committed_hint=False)

        external_ref = f"TP-{domain[:3].upper()}-{uuid.uuid4().hex[:10].upper()}"
        vendor_status = "confirmed"
        if self.fault.applies_to(domain, "create") and self.fault.scenario == "verify_failure":
            # The vendor accepts the request but leaves the record unreadable.
            vendor_status = "unknown"

        vendor = self._vendor_session()
        try:
            vendor.add(
                ProviderRecord(
                    provider_name=PROVIDER_NAME,
                    domain=domain,
                    external_ref=external_ref,
                    idempotency_key=idempotency_key,
                    status=vendor_status,
                    amount=amount,
                    currency=payload.get("currency", "INR"),
                    payload=payload,
                )
            )
            vendor.commit()
        finally:
            vendor.close()

        if self.fault.applies_to(domain, "create") and self.fault.scenario == "timeout_after_commit":
            self._audit(
                "create", domain, "timeout", request, {}, booking_id, idempotency_key,
                error="timeout after commit",
            )
            raise ProviderTimeout("Provider timed out after committing", committed_hint=True)

        self._audit(
            "create", domain, "ok", request, {"external_ref": external_ref, "status": vendor_status},
            booking_id, idempotency_key,
        )
        return ProviderRecordDTO(
            external_ref=external_ref,
            status=vendor_status,
            amount=amount,
            currency=payload.get("currency", "INR"),
            payload=payload,
        )

    # ------------------------------------------------------------ read-backs
    def _row_to_dto(self, row: ProviderRecord) -> ProviderRecordDTO:
        return ProviderRecordDTO(
            external_ref=row.external_ref,
            status=row.status,
            amount=Decimal(row.amount),
            currency=row.currency,
            payload=dict(row.payload or {}),
            provider_name=row.provider_name,
        )

    def find_by_idempotency_key(self, idempotency_key: str) -> Optional[ProviderRecordDTO]:
        vendor = self._vendor_session()
        try:
            row = (
                vendor.query(ProviderRecord)
                .filter(ProviderRecord.idempotency_key == idempotency_key)
                .one_or_none()
            )
            return self._row_to_dto(row) if row else None
        finally:
            vendor.close()

    def get_record(self, external_ref: str) -> Optional[ProviderRecordDTO]:
        vendor = self._vendor_session()
        try:
            row = (
                vendor.query(ProviderRecord)
                .filter(ProviderRecord.external_ref == external_ref)
                .one_or_none()
            )
            return self._row_to_dto(row) if row else None
        finally:
            vendor.close()

    def verify_booking(self, external_ref: str, expected_amount: Decimal, booking_id: int | None = None,
                       domain: str = "flower") -> ProviderRecordDTO:
        """Read the vendor record back and prove it matches what we booked."""
        self._sleep()
        record = self.get_record(external_ref)
        if record is None:
            self._audit("verify", domain, "failed", {"external_ref": external_ref}, {},
                        booking_id, error="record not found")
            raise ProviderVerificationError("Provider record not found during verification")
        if record.status != "confirmed":
            self._audit("verify", domain, "failed", {"external_ref": external_ref},
                        {"status": record.status}, booking_id,
                        error=f"unexpected status {record.status}")
            raise ProviderVerificationError(
                f"Provider record status is '{record.status}', expected 'confirmed'"
            )
        if Decimal(record.amount) != Decimal(expected_amount):
            self._audit("verify", domain, "failed", {"external_ref": external_ref},
                        {"amount": str(record.amount)}, booking_id, error="amount mismatch")
            raise ProviderVerificationError(
                f"Provider amount {record.amount} does not match booked amount {expected_amount}"
            )
        self._audit("verify", domain, "ok", {"external_ref": external_ref},
                    {"status": record.status, "amount": str(record.amount)}, booking_id)
        return record

    # -------------------------------------------------------------- mutations
    def _mutate(self, external_ref: str, changes: dict[str, Any], new_status: str | None = None) -> ProviderRecordDTO:
        vendor = self._vendor_session()
        try:
            row = (
                vendor.query(ProviderRecord)
                .filter(ProviderRecord.external_ref == external_ref)
                .with_for_update()
                .one_or_none()
            )
            if row is None:
                raise ProviderOperationError("Provider record not found")
            payload = dict(row.payload or {})
            payload.update(changes)
            row.payload = payload
            if new_status:
                row.status = new_status
            vendor.commit()
            vendor.refresh(row)
            return self._row_to_dto(row)
        finally:
            vendor.close()

    def cancel_booking(self, external_ref: str, domain: str, booking_id: int | None = None) -> ProviderRecordDTO:
        self._sleep()
        if self.fault.applies_to(domain, "cancel"):
            self._audit("cancel", domain, "failed", {"external_ref": external_ref}, {},
                        booking_id, error="provider rejected cancellation")
            raise ProviderOperationError("Provider rejected the cancellation request")
        dto = self._mutate(external_ref, {"cancelled": True}, new_status="cancelled")
        self._audit("cancel", domain, "ok", {"external_ref": external_ref}, {"status": dto.status}, booking_id)
        return dto

    def update_delivery_address(self, external_ref: str, address: str, booking_id: int | None = None) -> ProviderRecordDTO:
        self._sleep()
        if self.fault.applies_to("flower", "update_address"):
            self._audit("update_address", "flower", "failed", {"external_ref": external_ref}, {},
                        booking_id, error="provider rejected address change")
            raise ProviderOperationError("Provider rejected the delivery address change")
        dto = self._mutate(external_ref, {"delivery_address": address})
        self._audit("update_address", "flower", "ok", {"external_ref": external_ref},
                    {"delivery_address": address}, booking_id)
        return dto

    def reschedule_appointment(
        self, external_ref: str, appointment_date: str, slot_time: str, booking_id: int | None = None
    ) -> ProviderRecordDTO:
        self._sleep()
        if self.fault.applies_to("doctor", "reschedule"):
            self._audit("reschedule", "doctor", "failed", {"external_ref": external_ref}, {},
                        booking_id, error="provider rejected reschedule")
            raise ProviderOperationError("Provider rejected the reschedule request")
        dto = self._mutate(
            external_ref, {"appointment_date": appointment_date, "slot_time": slot_time}
        )
        self._audit("reschedule", "doctor", "ok", {"external_ref": external_ref},
                    {"appointment_date": appointment_date, "slot_time": slot_time}, booking_id)
        return dto

    # ------------------------------------------------------------- payments
    @staticmethod
    def issue_fake_payment_token() -> str:
        """Returns a clearly fake token. No real payment credential is handled."""
        return f"MOCK-PAY-{secrets.token_hex(8).upper()}"
