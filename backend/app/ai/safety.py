"""Healthcare safeguards applied before the LLM sees a message."""
from __future__ import annotations

import re

_EMERGENCY_PATTERNS = [
    r"chest pain", r"pain in (my|his|her|the) chest", r"heart attack", r"can'?t breathe", r"cannot breathe",
    r"(difficulty|trouble|struggling) breathing", r"short(ness)? of breath", r"not breathing", r"unconscious",
    r"passed out", r"fainted", r"severe(ly)? bleed", r"bleeding (heavily|a lot|won'?t stop)", r"\bstroke\b",
    r"face (is )?drooping", r"slurred speech", r"seizure", r"overdose", r"poison(ed|ing)",
    r"suicid", r"kill (myself|himself|herself)", r"end my life", r"want to die", r"self[- ]harm",
    r"severe allergic", r"anaphyla", r"throat (is )?(closing|swelling)", r"chok(e|ing)", r"\bemergency\b",
    r"accident", r"badly (hurt|injured)", r"head injury",
]
_EMERGENCY_RE = re.compile("|".join(_EMERGENCY_PATTERNS), re.IGNORECASE)
_SELF_HARM_RE = re.compile(r"suicid|kill (myself|himself|herself)|end my life|want to die|self[- ]harm", re.IGNORECASE)


def detect_emergency(text: str) -> bool:
    return bool(_EMERGENCY_RE.search(text or ""))


def emergency_response(text: str, emergency_number: str, clinic_phone: str | None) -> str:
    if _SELF_HARM_RE.search(text or ""):
        return (
            f"I'm really sorry you're going through this. Your safety matters. Please call {emergency_number} right now, "
            "or go to the nearest emergency department. If you can, reach out to someone you trust to stay with you. "
            "I can also connect you with a member of our staff."
        )
    extra = f" You can also call the clinic directly on {clinic_phone}." if clinic_phone else ""
    return (
        f"This may be a medical emergency. Please call {emergency_number} immediately or go to the nearest emergency "
        f"room. Please don't wait for an appointment.{extra} If this is not an emergency, just tell me and I can help "
        "you book an appointment."
    )


# ---------------------------------------------------------------- grounding of spoken appointment times
_TIME_RE = re.compile(r"\b(1[0-2]|0?[1-9])(?:[:.]([0-5]\d))?\s*([ap])\.?\s?m\b\.?", re.IGNORECASE)


def extract_times(text: str) -> set[tuple[int, int, str]]:
    """'9 AM', '9:00 a.m.', '10.30pm' -> {(9, 0, 'a'), (10, 30, 'p')}."""
    return {(int(h), int(m or 0), ap.lower()) for h, m, ap in _TIME_RE.findall(text or "")}


def ungrounded_times(spoken: str, grounded: set[tuple[int, int, str]]) -> set[tuple[int, int, str]]:
    return extract_times(spoken) - grounded


def format_times(times: set[tuple[int, int, str]]) -> str:
    return ", ".join(f"{h}:{m:02d} {ap.upper()}M" for h, m, ap in sorted(times))
