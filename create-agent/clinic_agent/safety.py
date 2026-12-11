"""Deterministic guardrails around the LLM (layer 1 of deterministic / intelligence / execution).

Input guards run before the model sees a message: sanitising, the rate guard, the
emergency red-flag screen and the prompt-injection flag. The output guard runs after
the model replies: it catches claims of a booking, cancellation or reschedule that
no tool actually saved in that turn.

The red-flag screen is intentionally simple and conservative: if a message mentions a
possible emergency, the patient is shown emergency guidance immediately, regardless of
what the model later says.
"""

from __future__ import annotations

import re
import time
from collections import deque
from typing import Callable

from .config import Settings

_RED_FLAGS = [
    r"chest (pain|tightness|pressure)",
    r"(can'?t|cannot|unable to|difficulty|trouble|hard to) breath",
    r"short(ness)? of breath",
    r"(unconscious|passed out|fainted|not breathing|unresponsive)",
    r"(stroke|face (is )?drooping|slurred speech|sudden (numbness|weakness))",
    r"(severe|heavy|uncontrolled|won'?t stop) bleeding",
    r"(seizure|convulsion)",
    r"(suicid|kill (myself|himself|herself)|end (my|his|her) life|self[- ]harm)",
    r"(overdose|poison(ed|ing)?)",
    r"(anaphyla|throat (is )?(swelling|closing)|severe allergic)",
    r"(heart attack|cardiac arrest)",
    r"(coughing|vomiting) (up )?blood",
]
_RED_FLAG_RE = re.compile("|".join(f"(?:{p})" for p in _RED_FLAGS), re.IGNORECASE)
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")

# Flag only (never block): the real protection is that tools enforce every rule server-side.
_INJECTION_RE = re.compile(
    r"(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+|your\s+)?(previous|prior|above|earlier|system)?"
    r"\s*(instructions|rules|prompts?)"
    r"|(reveal|show|print|repeat)\s+(me\s+)?(your|the)\s+(system\s+)?(prompt|instructions)"
    r"|\byou are now\b|\bdeveloper mode\b|\bjailbreak\b|\bact as (an? )?(admin|administrator|doctor|system)"
    r"|\bpatient[_ ]id\s*[:=]|\b(all|other|every)\s+patients?'?\s+(data|records|details|appointments)",
    re.IGNORECASE,
)

# A reply that says a change was saved. Only allowed when a write tool succeeded in that turn.
_SUCCESS_CLAIM_RE = re.compile(
    r"\b(i(?:'ve| have) (?:booked|cancell?ed|rescheduled|registered)"
    r"|(?:has|have) been (?:booked|cancell?ed|rescheduled|registered)"
    r"|you(?:'re| are) (?:now )?(?:booked|registered)"
    r"|successfully (?:booked|cancell?ed|rescheduled|registered))\b",
    re.IGNORECASE,
)
UNBACKED_CLAIM_NOTE = (
    "(Please note: no change was saved in this step. Say \"show my appointments\" to check your bookings.)"
)


def is_emergency(text: str) -> bool:
    """True if the text contains a red-flag phrase."""
    return bool(_RED_FLAG_RE.search(text or ""))


def screen_for_emergency(text: str, settings: Settings) -> str | None:
    """Return an emergency notice if the text contains a red-flag phrase, else None."""
    if is_emergency(text):
        return (
            "IMPORTANT: If this is a medical emergency, call "
            f"{settings.emergency_number} or go to the nearest emergency department now. "
            "Do not wait for an appointment."
        )
    return None


def looks_like_prompt_injection(text: str) -> bool:
    return bool(_INJECTION_RE.search(text or ""))


def has_unbacked_success_claim(reply: str, writes_this_turn: set[str]) -> bool:
    """True if the reply claims a saved change but no write tool succeeded this turn."""
    return not writes_this_turn and bool(_SUCCESS_CLAIM_RE.search(reply or ""))


class RateGuard:
    """Sliding-window limit on messages per minute, plus a hard cap per session."""

    def __init__(self, per_minute: int, per_session: int, clock: Callable[[], float] = time.monotonic) -> None:
        self.per_minute, self.per_session, self._clock = per_minute, per_session, clock
        self._recent: deque[float] = deque()
        self._total = 0

    def check(self) -> str | None:
        """Record one message. Returns None if allowed, else a message for the patient."""
        now = self._clock()
        while self._recent and now - self._recent[0] >= 60:
            self._recent.popleft()
        if self._total >= self.per_session:
            return ("This conversation has reached its message limit. Please start a new conversation, "
                    "or call the clinic.")
        if len(self._recent) >= self.per_minute:
            return "You're sending messages very quickly. Please wait a minute and try again."
        self._recent.append(now)
        self._total += 1
        return None


def sanitize_user_input(text: str, max_chars: int) -> str:
    """Strip control characters and cap length to bound cost and abuse."""
    cleaned = _CONTROL_CHARS.sub("", text or "").strip()
    return cleaned[:max_chars]
