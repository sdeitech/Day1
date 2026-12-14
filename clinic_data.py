"""Clinic configuration, doctor schedules, fees, and escalation rules."""

from dataclasses import dataclass
from typing import Dict, List


@dataclass(frozen=True)
class Doctor:
    id: str
    name: str
    specialty: str
    timings: str
    fee: int
    available_days: List[str]
    slots: List[str]


CLINIC_INFO: Dict[str, str] = {
    "name": "Sunrise Health Clinic",
    "address": "123 Wellness Avenue, Suite 200, Downtown",
    "phone": "+1 (555) 234-5678",
    "staff_desk": "Front Desk / Triage Nurse at +1 (555) 234-5678 (ext. 1)",
    "general_timings": "Monday to Saturday, 8:00 AM - 7:00 PM (Closed Sundays)",
    "parking": "Free patient parking available in the underground garage.",
}

DOCTORS: Dict[str, Doctor] = {
    "dr_smith": Doctor(
        id="dr_smith",
        name="Dr. Elena Smith",
        specialty="General Physician",
        timings="Mon-Fri, 9:00 AM - 2:00 PM",
        fee=80,
        available_days=["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
        slots=["09:00 AM", "10:00 AM", "11:00 AM", "12:00 PM", "01:00 PM"],
    ),
    "dr_patel": Doctor(
        id="dr_patel",
        name="Dr. Arjun Patel",
        specialty="Dermatologist",
        timings="Mon, Wed, Fri, 2:00 PM - 6:00 PM",
        fee=120,
        available_days=["Monday", "Wednesday", "Friday"],
        slots=["02:00 PM", "03:00 PM", "04:00 PM", "05:00 PM"],
    ),
    "dr_lee": Doctor(
        id="dr_lee",
        name="Dr. Hannah Lee",
        specialty="Pediatrician",
        timings="Tue, Thu, Sat, 10:00 AM - 4:00 PM",
        fee=100,
        available_days=["Tuesday", "Thursday", "Saturday"],
        slots=["10:00 AM", "11:00 AM", "12:00 PM", "02:00 PM", "03:00 PM"],
    ),
}

URGENT_KEYWORDS = {
    "emergency",
    "urgent",
    "chest pain",
    "shortness of breath",
    "can't breathe",
    "cannot breathe",
    "bleeding",
    "unconscious",
    "fainted",
    "seizure",
    "stroke",
    "heart attack",
    "severe pain",
    "high fever",
    "allergic reaction",
    "suicide",
    "overdose",
}

MEDICAL_KEYWORDS = {
    "symptom",
    "symptoms",
    "diagnosis",
    "diagnose",
    "prescription",
    "prescribe",
    "medication",
    "medicine",
    "dosage",
    "dose",
    "side effect",
    "side effects",
    "rash",
    "infection",
    "fever",
    "cough",
    "headache",
    "dizzy",
    "dizziness",
    "nausea",
    "vomit",
    "test results",
    "lab results",
    "blood test",
    "x-ray",
    "medical advice",
    "should i take",
}
