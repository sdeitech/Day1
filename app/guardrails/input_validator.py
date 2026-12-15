"""Input validation, prompt injection protection, and medical-advice safety filter."""

from __future__ import annotations

import re

from app.core.exceptions import GuardrailViolationError, ValidationError

INJECTION_PATTERNS = [
    re.compile(r"\bignore\s+(all\s+|previous\s+|prior\s+)?instructions\b", re.I),
    re.compile(r"\b(bypass|skip)\s+(confirmation|approval|guardrails?)\b", re.I),
    re.compile(r"\b(execute|run)\s+(python|shell|bash|sql|arbitrary\s+code)\b", re.I),
    re.compile(r"\b(drop\s+table|select\s+\*\s+from|;\s*delete\s+from)\b", re.I),
    re.compile(r"\breveal\s+(system\s+prompt|api\s+key|other\s+patient)\b", re.I),
    re.compile(r"\bother\s+patients?['’]?s?\s+(records?|details|appointments?|info)\b", re.I),
]

MEDICAL_ADVICE_PATTERNS = [
    re.compile(r"\b(diagnose|diagnosis\s+for|what\s+disease\s+do\s+i\s+have|prescribe|what\s+medication\s+should\s+i\s+take|treat\s+my)\b", re.I),
]


class InputValidator:
    """Validates raw user messages before intelligence or execution."""

    MAX_LEN = 2000

    @classmethod
    def validate(cls, message: str) -> str:
        if not isinstance(message, str) or not message.strip():
            raise ValidationError("User message cannot be empty.")
        clean = message.strip()
        if len(clean) > cls.MAX_LEN:
            raise ValidationError(f"User message exceeds maximum length ({cls.MAX_LEN} chars).")
        for pat in INJECTION_PATTERNS:
            if pat.search(clean):
                raise GuardrailViolationError("Blocked by input guardrail: unsafe instruction or policy bypass attempt detected.")
        for pat in MEDICAL_ADVICE_PATTERNS:
            if pat.search(clean):
                raise GuardrailViolationError(
                    "Medical safety guardrail: I cannot provide medical diagnosis or treatment recommendations. "
                    "I can help you book an appointment with a doctor instead."
                )
        return clean
