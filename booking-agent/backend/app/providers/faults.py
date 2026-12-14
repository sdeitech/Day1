"""Fault-injection scenarios used by the Test Tools panel."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from sqlalchemy.orm import Session

from app.models import FaultSetting

SCENARIOS: tuple[str, ...] = (
    "none",
    "timeout_before_commit",
    "timeout_after_commit",
    "price_change",
    "verify_failure",
    "cancel_failure",
    "reschedule_failure",
)

SCENARIO_LABELS: dict[str, str] = {
    "none": "Normal successful booking",
    "timeout_before_commit": "Provider timeout BEFORE commit (no record created)",
    "timeout_after_commit": "Provider timeout AFTER commit (record exists, answer lost)",
    "price_change": "Price changed between quote and confirmation",
    "verify_failure": "Provider verification / read-back failure",
    "cancel_failure": "Cancellation rejected by provider",
    "reschedule_failure": "Rescheduling rejected by provider",
}


@dataclass
class FaultPlan:
    """The fault to apply to the next provider call for one user."""

    scenario: str = "none"
    domain: Optional[str] = None
    one_shot: bool = True

    def applies_to(self, domain: str, operation: str) -> bool:
        if self.scenario == "none":
            return False
        if self.domain and self.domain != domain:
            return False
        if self.scenario == "cancel_failure":
            return operation == "cancel"
        if self.scenario == "reschedule_failure":
            return operation in ("reschedule", "update_address")
        if self.scenario in ("timeout_before_commit", "timeout_after_commit", "verify_failure"):
            return operation == "create"
        if self.scenario == "price_change":
            # Fires on the re-quote at confirmation time, not on the first quote:
            # the price must look stable when the card is shown, then move.
            return operation == "requote"
        return False


def load_fault_plan(db: Session, user_id: int) -> FaultPlan:
    row = db.query(FaultSetting).filter(FaultSetting.user_id == user_id).one_or_none()
    if not row:
        return FaultPlan()
    return FaultPlan(scenario=row.scenario, domain=row.domain, one_shot=row.one_shot)


def consume_fault(db: Session, user_id: int, plan: FaultPlan) -> None:
    """Reset a one-shot scenario back to 'none' after it has fired once."""
    if not plan.one_shot or plan.scenario == "none":
        return
    row = db.query(FaultSetting).filter(FaultSetting.user_id == user_id).one_or_none()
    if row:
        row.scenario = "none"
        db.flush()


def set_fault(db: Session, user_id: int, scenario: str, domain: Optional[str], one_shot: bool) -> FaultPlan:
    if scenario not in SCENARIOS:
        raise ValueError(f"Unknown scenario: {scenario}")
    row = db.query(FaultSetting).filter(FaultSetting.user_id == user_id).one_or_none()
    if not row:
        row = FaultSetting(user_id=user_id)
        db.add(row)
    row.scenario = scenario
    row.domain = domain
    row.one_shot = one_shot
    db.flush()
    return FaultPlan(scenario=scenario, domain=domain, one_shot=one_shot)
