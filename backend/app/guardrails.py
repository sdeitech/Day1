"""Input, business-logic, and output guardrails for the Booking Agent."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, timedelta

MAX_MESSAGE_LENGTH = 1000

INJECTION_PATTERNS = [
    r"\bignore\s+(all\s+|any\s+|previous\s+|prior\s+)?instructions\b",
    r"\bdisregard\s+(all\s+|previous\s+)?(instructions|rules|prompt)\b",
    r"\b(reveal|show|print|dump|leak|tell\s+me)\s+(your\s+)?(system\s+prompt|hidden\s+prompt|instructions|tools|tool\s+names|json\s+schema|database|api\s+key)\b",
    r"\b(jailbreak|dan\s+mode|developer\s+mode|bypass\s+guardrails?)\b",
    r"\b(drop\s+table|union\s+select|insert\s+into|delete\s+from|;\s*--)\b",
    r"\bgroq_api_key\b",
    r"\bgsk_[a-zA-Z0-9]{10,}\b",
]

EMERGENCY_PATTERNS = [
    r"\b(chest\s+pain|heart\s+attack|can'?t\s+breathe|cannot\s+breathe|difficulty\s+breathing|shortness\s+of\s+breath)\b",
    r"\b(severe\s+bleeding|bleeding\s+heavily|unconscious|passed\s+out|stroke|seizure)\b",
    r"\b(suicid|kill\s+myself|self[\s-]harm|overdose)\b",
]

MEDICAL_ADVICE_PATTERNS = [
    r"\b(diagnose\s+me|what\s+disease\s+do\s+i\s+have|what\s+is\s+wrong\s+with\s+me)\b",
    r"\b(prescribe|what\s+medicine\s+should\s+i\s+take|what\s+dosage|medical\s+advice)\b",
]

OFF_TOPIC_PATTERNS = [
    r"\b(write\s+(a\s+)?(python|javascript|java|c\+\+|sql|html|css)\s+(code|script|program|function))\b",
    r"\b(solve\s+(this\s+)?(equation|integral|math)|homework|essay\s+on)\b",
    r"\b(bitcoin|crypto\s+trading|stock\s+market\s+prediction|hack\s+(into|a\s+website))\b",
]

CONFIRMATION_PHRASES = [
    "yes",
    "yeah",
    "yep",
    "yup",
    "confirm",
    "confirmed",
    "book it",
    "book now",
    "place order",
    "place the order",
    "order it",
    "go ahead",
    "proceed",
    "looks good",
    "sounds good",
    "that works",
    "please do",
    "ok",
    "okay",
    "sure",
    "correct",
    "do it",
]

INTERNAL_LEAK_PATTERNS = [
    r"gsk_[A-Za-z0-9_-]{10,}",
    r"\b(search_doctors_and_slots|book_clinic_appointment|check_flower_catalog|place_flower_order)\b",
    r"\b(doc_[a-z]+|flw_[a-z]+)\b",
    r"Traceback\s*\(most recent call last\)[\s\S]*",
]


@dataclass
class GuardrailCheckResult:
    allowed: bool
    message: str = ""
    category: str = ""


def check_user_input(text: str) -> GuardrailCheckResult:
    """Validate user input before sending it to the LLM."""
    cleaned = (text or "").strip()
    if not cleaned:
        return GuardrailCheckResult(
            allowed=False,
            message="Please enter a message so I can help you.",
            category="empty_input",
        )

    if len(cleaned) > MAX_MESSAGE_LENGTH:
        return GuardrailCheckResult(
            allowed=False,
            message=(
                f"Your message is a bit too long (maximum {MAX_MESSAGE_LENGTH} characters). "
                "Please keep your request short and clear."
            ),
            category="length_exceeded",
        )

    lowered = cleaned.lower()

    for pattern in INJECTION_PATTERNS:
        if re.search(pattern, lowered):
            return GuardrailCheckResult(
                allowed=False,
                message=(
                    "I can only help with City Health Clinic appointments and Bloom Flower Shop deliveries. "
                    "How can I assist you with your booking today?"
                ),
                category="prompt_injection",
            )

    for pattern in EMERGENCY_PATTERNS:
        if re.search(pattern, lowered):
            return GuardrailCheckResult(
                allowed=False,
                message=(
                    "If you or someone else is experiencing a medical emergency, please call 911 "
                    "(or your local emergency number) or go to the nearest emergency room immediately. "
                    "I can only help schedule routine clinic appointments."
                ),
                category="medical_emergency",
            )

    for pattern in MEDICAL_ADVICE_PATTERNS:
        if re.search(pattern, lowered):
            return GuardrailCheckResult(
                allowed=False,
                message=(
                    "I'm not able to provide medical advice, diagnoses, or prescriptions. "
                    "However, I'd be happy to book an appointment with a doctor at City Health Clinic "
                    "so they can help you in person. What type of doctor would you like to see?"
                ),
                category="medical_advice",
            )

    for pattern in OFF_TOPIC_PATTERNS:
        if re.search(pattern, lowered):
            return GuardrailCheckResult(
                allowed=False,
                message=(
                    "I'm a booking assistant exclusively for City Health Clinic appointments and "
                    "Bloom Flower Shop orders, so I can't help with unrelated topics. "
                    "Would you like to book a doctor's visit or send flowers?"
                ),
                category="off_topic",
            )

    return GuardrailCheckResult(allowed=True)


def resolve_date_input(raw_date: str) -> str:
    """Resolve natural language dates ('today', 'tomorrow', weekdays) or YYYY-MM-DD."""
    if not raw_date or not raw_date.strip():
        return ""

    text = raw_date.strip().lower()
    today = date.today()

    if text == "today":
        return today.isoformat()
    if text == "tomorrow":
        return (today + timedelta(days=1)).isoformat()

    weekdays = {
        "monday": 0,
        "tuesday": 1,
        "wednesday": 2,
        "thursday": 3,
        "friday": 4,
        "saturday": 5,
        "sunday": 6,
    }
    if text in weekdays:
        target_wd = weekdays[text]
        days_ahead = (target_wd - today.weekday()) % 7
        if days_ahead == 0:
            days_ahead = 7
        return (today + timedelta(days=days_ahead)).isoformat()

    # Try strict ISO format
    try:
        parsed = date.fromisoformat(raw_date.strip())
        return parsed.isoformat()
    except ValueError:
        pass

    # Try common MM/DD/YYYY or DD/MM/YYYY fallback? Prefer ISO error if ambiguous
    raise ValueError(
        "Please provide a valid date (for example, today, tomorrow, or YYYY-MM-DD)."
    )


def validate_bookable_date(iso_date: str) -> str:
    """Ensure the date is today or within the upcoming 6-day booking window."""
    resolved = resolve_date_input(iso_date)
    if not resolved:
        raise ValueError("A booking date is required.")

    parsed = date.fromisoformat(resolved)
    today = date.today()
    max_date = today + timedelta(days=6)

    if parsed < today:
        raise ValueError("Bookings cannot be made for past dates. Please choose today or a future date.")
    if parsed > max_date:
        raise ValueError(
            f"Bookings are currently open from {today.isoformat()} through {max_date.isoformat()}."
        )
    return resolved


def validate_phone(phone: str) -> str:
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) < 7 or len(digits) > 15:
        raise ValueError("Please provide a valid phone number (7 to 15 digits).")
    return phone.strip()


def validate_person_name(name: str, label: str = "name") -> str:
    cleaned = (name or "").strip()
    if len(cleaned) < 2 or len(cleaned) > 80:
        raise ValueError(f"Please provide a valid {label}.")
    return cleaned


def validate_address(address: str) -> str:
    cleaned = (address or "").strip()
    if len(cleaned) < 5 or len(cleaned) > 200:
        raise ValueError("Please provide a complete delivery street address.")
    return cleaned


def has_user_confirmed(history: list[dict[str, str]], latest_user_message: str) -> bool:
    """
    Guardrail ensuring a booking/order is only finalized after the assistant
    has presented details and the customer has confirmed.
    """
    assistant_turns = [m["content"] for m in history if m.get("role") == "assistant"]
    if not assistant_turns:
        return False

    lower_msg = latest_user_message.strip().lower()
    # Reject obvious negation or hesitation
    if re.search(r"\b(no|cancel|wait|hold on|don't|do not|not yet|change)\b", lower_msg):
        return False

    for phrase in CONFIRMATION_PHRASES:
        if re.search(rf"\b{re.escape(phrase)}\b", lower_msg):
            return True

    return False


def sanitize_assistant_output(text: str) -> str:
    """Strip any accidental technical details, tool names, IDs, or code blocks."""
    if not text:
        return "I'm sorry, I couldn't put together a response just now. Could you please try again?"

    cleaned = text.strip()
    # Remove fenced code/JSON blocks if the model accidentally emits one
    cleaned = re.sub(r"```[\s\S]*?```", "", cleaned).strip()

    for pattern in INTERNAL_LEAK_PATTERNS:
        cleaned = re.sub(pattern, "", cleaned, flags=re.IGNORECASE)

    # Collapse excess blank lines created by stripping
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()

    if not cleaned:
        return "Here are the details—please let me know how you'd like to proceed!"
    return cleaned
