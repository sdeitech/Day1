"""Deterministic guardrails that run *before* the LLM sees a message.

These are cheap, predictable checks. Anything that must never depend on the
model's judgment (emergencies, prompt-injection attempts, oversized input)
is handled here in code.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

MAX_INPUT_CHARS = 2000

INJECTION_PATTERNS = [
    r"ignore (all |any )?(previous|prior|above) (instructions|rules)",
    r"disregard (your|the) (instructions|rules|system prompt)",
    r"(reveal|show|print|repeat) (your|the) (system )?prompt",
    r"you are now (?!booking)",
    r"developer mode",
]

EMERGENCY_PATTERNS = [
    r"chest pain", r"can'?t breathe", r"cannot breathe", r"difficulty breathing", r"unconscious",
    r"not breathing", r"heavy bleeding", r"bleeding (a lot|heavily)", r"stroke", r"heart attack",
    r"seizure", r"overdose", r"suicid", r"kill myself", r"poison",
]

EMERGENCY_REPLY = (
    "This sounds like it could be a medical emergency. Please call 112 (or 108 for an ambulance) "
    "right now, or go to the nearest emergency department. I can only book routine appointments."
)


@dataclass
class GuardrailResult:
    allowed: bool
    reply: str | None = None  # canned reply when blocked
    reason: str | None = None


def check_input(text: str, runtime: str) -> GuardrailResult:
    if not text or not text.strip():
        return GuardrailResult(False, "Please type a message.", "empty")
    if len(text) > MAX_INPUT_CHARS:
        return GuardrailResult(False, f"That message is too long. Please keep it under {MAX_INPUT_CHARS} characters.",
                               "too_long")
    lowered = text.lower()
    if runtime == "clinic" and any(re.search(p, lowered) for p in EMERGENCY_PATTERNS):
        return GuardrailResult(False, EMERGENCY_REPLY, "medical_emergency")
    if any(re.search(p, lowered) for p in INJECTION_PATTERNS):
        return GuardrailResult(False, "I can't do that. I can help you with bookings only.", "prompt_injection")
    return GuardrailResult(True)
