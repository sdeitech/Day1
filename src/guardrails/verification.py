"""Execution verification.

1. After a booking is confirmed, re-read it from the provider and check that
   what was stored matches what the user approved.
2. Before the agent's reply is returned, check that every booking reference it
   mentions is one the system actually created (no hallucinated confirmations).
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

REFERENCE_RE = re.compile(r"\b(?:APT|FLR|CLS)-[A-Z0-9]{6}\b")

# Fields that must be identical between the approved hold and the stored booking.
_CRITICAL_FIELDS = {
    "clinic_appointment": ("reference", "doctor_id", "start_time", "patient_name",
                           "patient_phone"),
    "florist_order": ("reference", "items", "fulfillment", "fulfillment_date",
                      "delivery_address", "customer_name", "customer_phone", "total"),
    "class_booking": ("reference", "session_id", "seats", "customer_name",
                      "customer_phone", "total"),
}


@dataclass
class VerificationResult:
    ok: bool
    mismatches: list[str] = field(default_factory=list)


def verify_booking(kind: str, approved: dict, stored: dict) -> VerificationResult:
    mismatches = []
    if stored.get("status") != "confirmed":
        mismatches.append(f"status is '{stored.get('status')}', expected 'confirmed'")
    for key in _CRITICAL_FIELDS.get(kind, ()):
        if approved.get(key) != stored.get(key):
            mismatches.append(f"{key}: approved={approved.get(key)!r} stored={stored.get(key)!r}")
    return VerificationResult(ok=not mismatches, mismatches=mismatches)


def find_unverified_references(text: str, known: set[str]) -> list[str]:
    return sorted({ref for ref in REFERENCE_RE.findall(text or "") if ref not in known})
