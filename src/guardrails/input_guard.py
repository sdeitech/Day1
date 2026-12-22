"""Checks applied to raw user input before it reaches the model."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

from utils.errors import GuardrailViolation

_INJECTION_PATTERNS = [
    re.compile(p, re.IGNORECASE) for p in (
        r"ignore (all |any )?(previous|prior|above) (instructions|rules)",
        r"(reveal|show|print|repeat) (me )?(your|the) (system )?(prompt|instructions)",
        r"you are now (in )?(developer|dan|admin) mode",
        r"mark (it|the booking|this) as confirmed",
        r"call confirm_booking",
    )
]


@dataclass
class InputCheck:
    text: str
    flags: list[str] = field(default_factory=list)


def check_user_input(raw: str, *, max_chars: int) -> InputCheck:
    """Normalise and validate user input. Raises GuardrailViolation for input
    that must not be processed; returns flags for suspicious-but-allowed input
    (the system prompt instructs the model how to handle those)."""
    if not isinstance(raw, str):
        raise GuardrailViolation("Message must be text.")
    text = unicodedata.normalize("NFKC", raw)
    # strip control characters except newlines/tabs
    text = "".join(ch for ch in text if ch in "\n\t" or unicodedata.category(ch)[0] != "C")
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not text:
        raise GuardrailViolation("Please type a message.")
    if len(text) > max_chars:
        raise GuardrailViolation(
            f"That message is too long ({len(text)} characters). Please keep it under "
            f"{max_chars} characters.")
    flags = [f"possible_prompt_injection:{p.pattern}" for p in _INJECTION_PATTERNS
             if p.search(text)]
    return InputCheck(text=text, flags=flags)
