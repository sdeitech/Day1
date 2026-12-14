"""Keyword / regex intent parser used when no Anthropic API key is configured.

It is deliberately conservative: it never infers an approval. Words such as
"yes" or "confirm" map to the ``confirm_attempt`` intent, which the agent
answers by pointing the user at the Confirm button - it can never place a
booking.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Optional

from app.agent.dates import parse_date, parse_time_slot

FLOWER_TYPES = [
    "rose", "tulip", "lily", "lilies", "orchid", "sunflower", "carnation", "gerbera",
    "daisy", "jasmine",
]
FLOWER_CANON = {"lilies": "lily", "daisy": "gerbera", "jasmine": "carnation"}

SPECIALIZATIONS = {
    "cardiologist": "cardiologist", "cardiology": "cardiologist", "heart": "cardiologist",
    "dermatologist": "dermatologist", "dermatology": "dermatologist", "skin": "dermatologist",
    "general physician": "general physician", "gp": "general physician",
    "physician": "general physician", "general": "general physician",
    "dentist": "dentist", "dental": "dentist", "teeth": "dentist",
    "orthopedic": "orthopedic", "orthopaedic": "orthopedic", "ortho": "orthopedic",
    "bone": "orthopedic", "pediatrician": "pediatrician", "paediatrician": "pediatrician",
    "child specialist": "pediatrician", "ent": "ent",
}

CITIES = ["bengaluru", "bangalore", "mumbai", "delhi", "hyderabad", "chennai", "pune", "kolkata"]
CITY_CANON = {"bangalore": "Bengaluru"}

NUMBER_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
    "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "dozen": 12,
    "fifteen": 15, "twenty": 20, "half dozen": 6,
}

CONFIRM_WORDS = re.compile(
    r"^\s*(yes|yeah|yep|yup|ya|ok|okay|sure|confirm|confirmed|go ahead|do it|book it|"
    r"place (the )?(order|booking)|proceed|please book|that'?s? (fine|right|correct))\s*[.!]?\s*$",
    re.I,
)

GREETING = re.compile(r"^\s*(hi|hello|hey|yo|good (morning|afternoon|evening)|namaste)\b", re.I)


@dataclass
class ParseResult:
    intent: str
    domain: Optional[str] = None
    slots: dict[str, Any] = field(default_factory=dict)
    target_reference: Optional[str] = None
    confidence: float = 0.6
    source: str = "offline"


def _canon_city(text: str) -> Optional[str]:
    for c in CITIES:
        if re.search(rf"\b{c}\b", text, re.I):
            return CITY_CANON.get(c, c.title())
    return None


def _quantity(text: str) -> Optional[int]:
    m = re.search(r"\b(\d{1,3})\s*(?:x\s*)?(?:red |white |pink |yellow |purple |mixed )*"
                  r"(?:roses?|tulips?|lil(?:y|ies)|orchids?|sunflowers?|carnations?|gerberas?|"
                  r"flowers?|stems?|pieces?|pcs)\b", text, re.I)
    if m:
        return int(m.group(1))
    m = re.search(r"\b(half dozen|dozen|" + "|".join(NUMBER_WORDS) + r")\b", text, re.I)
    if m:
        return NUMBER_WORDS[m.group(1).lower()]
    m = re.search(r"^\s*(\d{1,3})\s*$", text)
    if m:
        return int(m.group(1))
    m = re.search(r"\b(?:quantity|qty)\s*[:=]?\s*(\d{1,3})\b", text, re.I)
    if m:
        return int(m.group(1))
    return None


def _flower_type(text: str) -> Optional[str]:
    for f in FLOWER_TYPES:
        if re.search(rf"\b{f}s?\b", text, re.I):
            return FLOWER_CANON.get(f, f)
    return None


def _specialization(text: str) -> Optional[str]:
    low = text.lower()
    for key in sorted(SPECIALIZATIONS, key=len, reverse=True):
        if re.search(rf"\b{re.escape(key)}\b", low):
            return SPECIALIZATIONS[key]
    return None


def _recipient(text: str) -> Optional[str]:
    patterns = [
        (r"(?i:\b(?:send|deliver|give|gift)\b).*?(?i:\bto\b)\s+([A-Z][\w'-]+(?:\s+[A-Z][\w'-]+)?)", 0),
        (r"(?i:\bfor\b)\s+([A-Z][\w'-]+(?:\s+[A-Z][\w'-]+)?)", 0),
        (r"\brecipient(?:'s)?\s*(?:name)?\s*[:=]\s*([\w'-]+(?:\s+[\w'-]+)?)", re.I),
    ]
    for pattern, flags in patterns:
        m = re.search(pattern, text, flags)
        if m:
            name = m.group(1).strip()
            if name.lower() not in {"me", "my", "the", "a", "an", "tomorrow", "today"}:
                return name
    return None


def _address(text: str) -> Optional[str]:
    m = re.search(r"\b(?:address|deliver to|ship to)\s*[:=]?\s*(.+)$", text, re.I)
    if m and len(m.group(1).strip()) >= 5:
        return m.group(1).strip()
    if re.search(r"\d", text) and len(text.strip()) >= 10 and "," in text:
        return text.strip()
    return None


def _reference(text: str) -> Optional[str]:
    m = re.search(r"\b(BK-[0-9A-F]{10})\b", text, re.I)
    return m.group(1).upper() if m else None


def parse(text: str, pending_slot: Optional[str] = None, active_domain: Optional[str] = None) -> ParseResult:
    """Classify a user message and extract whatever slots it carries."""
    raw = text.strip()
    low = raw.lower()

    if CONFIRM_WORDS.match(raw):
        return ParseResult(intent="confirm_attempt", domain=active_domain, confidence=0.95)

    if GREETING.match(raw) and len(raw.split()) <= 4:
        return ParseResult(intent="greeting", confidence=0.9)

    if re.search(r"\b(help|what can you do|how does this work|options)\b", low):
        return ParseResult(intent="help", confidence=0.8)

    ref = _reference(raw)

    if re.search(r"\b(cancel|call off|drop)\b", low) and not re.search(r"\bcancellation policy\b", low):
        return ParseResult(intent="cancel", domain=active_domain, target_reference=ref, confidence=0.85)

    if re.search(r"\b(reschedule|re-schedule|move|postpone|change)\b.*\b(appointment|slot|doctor|time)\b", low) or \
       re.search(r"\b(appointment|slot)\b.*\b(reschedule|move|postpone)\b", low):
        slots: dict[str, Any] = {}
        d = parse_date(raw)
        if d:
            slots["appointment_date"] = d.isoformat()
        s = parse_time_slot(raw)
        if s:
            slots["slot_time"] = s
        return ParseResult(intent="reschedule", domain="doctor", slots=slots,
                           target_reference=ref, confidence=0.85)

    if re.search(r"\b(change|update|modify|correct)\b.*\b(address|delivery address|location)\b", low) or \
       re.search(r"\baddress\b.*\b(change|update|wrong)\b", low):
        slots = {}
        addr = _address(raw)
        if addr:
            slots["delivery_address"] = addr
        return ParseResult(intent="change_address", domain="flower", slots=slots,
                           target_reference=ref, confidence=0.85)

    if re.search(r"\b(track|status|where is|what(?:'s| is) happening with|my bookings?|"
                 r"show (?:me )?(?:my )?(?:bookings?|orders?|appointments?)|list bookings?)\b", low):
        return ParseResult(intent="track", target_reference=ref, confidence=0.85)

    # ---- booking intents
    flower_signal = bool(re.search(
        r"\b(flower|flowers|bouquet|roses?|tulips?|lil(?:y|ies)|orchids?|sunflowers?|"
        r"carnations?|gerberas?|florist|deliver)\b", low))
    doctor_signal = bool(re.search(
        r"\b(doctor|doctors?|appointment|consult|consultation|clinic|checkup|check-up|"
        r"physician|specialist)\b", low)) or _specialization(low) is not None

    domain = None
    if flower_signal and not doctor_signal:
        domain = "flower"
    elif doctor_signal and not flower_signal:
        domain = "doctor"
    elif doctor_signal and flower_signal:
        domain = "doctor" if _specialization(low) else "flower"

    if domain is None and active_domain and pending_slot:
        domain = active_domain

    slots = extract_slots(raw, domain, pending_slot)

    if domain:
        booking_verb = bool(re.search(r"\b(book|send|order|deliver|schedule|arrange|get|buy|need|want)\b", low))
        if booking_verb or slots or pending_slot:
            return ParseResult(
                intent=f"book_{domain}", domain=domain, slots=slots,
                confidence=0.8 if booking_verb else 0.6,
            )

    if pending_slot and active_domain:
        return ParseResult(intent=f"book_{active_domain}", domain=active_domain,
                           slots=extract_slots(raw, active_domain, pending_slot), confidence=0.55)

    return ParseResult(intent="unknown", confidence=0.2)


def extract_slots(text: str, domain: Optional[str], pending_slot: Optional[str] = None) -> dict[str, Any]:
    """Pull every slot value the message contains for ``domain``."""
    slots: dict[str, Any] = {}
    if domain == "flower":
        ft = _flower_type(text)
        if ft:
            slots["flower_type"] = ft
        q = _quantity(text)
        if q:
            slots["quantity"] = q
        r = _recipient(text)
        if r:
            slots["recipient_name"] = r
        d = parse_date(text)
        if d:
            slots["delivery_date"] = d.isoformat()
        a = _address(text)
        if a:
            slots["delivery_address"] = a
    elif domain == "doctor":
        sp = _specialization(text)
        if sp:
            slots["specialization"] = sp
        c = _canon_city(text)
        if c:
            slots["city"] = c
        d = parse_date(text)
        if d:
            slots["appointment_date"] = d.isoformat()
        t = parse_time_slot(text)
        if t:
            slots["slot_time"] = t

    # A direct answer to a specific question wins over generic extraction.
    if pending_slot and pending_slot not in slots:
        cleaned = text.strip().strip(".!")
        if pending_slot in ("recipient_name", "patient_name") and 1 <= len(cleaned.split()) <= 4:
            slots[pending_slot] = cleaned.title() if cleaned.islower() else cleaned
        elif pending_slot == "delivery_address" and len(cleaned) >= 5:
            slots[pending_slot] = cleaned
        elif pending_slot == "quantity":
            m = re.search(r"\b(\d{1,3})\b", cleaned)
            if m:
                slots[pending_slot] = int(m.group(1))
        elif pending_slot == "city" and 1 <= len(cleaned.split()) <= 3:
            slots[pending_slot] = CITY_CANON.get(cleaned.lower(), cleaned.title())
    return slots
