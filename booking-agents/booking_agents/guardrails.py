"""Guardrails that run in code, around the model, so they hold even if the
model is tricked or makes a mistake.

1. Input checks: empty/very long messages, per-customer rate limit.
2. Emergency detector (clinic): urgent symptoms get a fixed emergency reply
   straight away, without waiting for the model.
3. Prompt-injection cleanup: text that imitates our system context is neutralised.
4. Output checks (clinic): replies that look like medicine/dose advice are replaced.
5. Privacy: phone numbers are masked in logs (see mask_phone).
The prompts add soft rules on top (stay on topic, confirm before booking, never
reveal instructions), and every booking rule (slots, prices, ownership by phone
number) is enforced inside the tools, not by the model.
"""
from __future__ import annotations

import os
import re
import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass

MAX_MESSAGE_CHARS = 1500
RATE_LIMIT = int(os.environ.get("RATE_LIMIT_PER_MINUTE", "12"))


@dataclass
class GuardResult:
    blocked: bool
    reply: str | None = None
    reason: str | None = None
    text: str | None = None  # cleaned text to pass to the model


# ---- rate limit (per process; use Redis for a shared limit across servers) ----
_hits: dict[str, deque] = defaultdict(deque)
_lock = threading.Lock()


def rate_limited(key: str, limit: int = RATE_LIMIT, window: float = 60.0) -> bool:
    now = time.monotonic()
    with _lock:
        q = _hits[key]
        while q and now - q[0] > window:
            q.popleft()
        if len(q) >= limit:
            return True
        q.append(now)
        return False


# ---- emergency detection (clinic) -------------------------------------------
EMERGENCY_PATTERNS = [
    r"chest pain", r"heart attack", r"can'?t breathe", r"cannot breathe", r"difficulty breathing",
    r"trouble breathing", r"short(ness)? of breath", r"unconscious", r"not breathing", r"fainted",
    r"heavy bleeding", r"bleeding (heavily|a lot|won'?t stop)", r"stroke", r"face (is )?drooping",
    r"seizure", r"fits?\b.*(child|baby)", r"poison", r"overdose", r"swallowed (pills|tablets|bleach|acid)",
    r"suicid", r"kill myself", r"end my life", r"want to die", r"self[- ]harm",
    r"severe (burn|injury|allergic)", r"accident", r"snake ?bite", r"anaphyla",
]
_emergency_re = re.compile("|".join(EMERGENCY_PATTERNS), re.I)
_selfharm_re = re.compile(r"suicid|kill myself|end my life|want to die|self[- ]harm", re.I)


def emergency_reply(text: str, emergency_note: str) -> str | None:
    if not _emergency_re.search(text):
        return None
    msg = ("This sounds like it could be an emergency. Please don't wait for an appointment. "
           f"{emergency_note}")
    if _selfharm_re.search(text):
        msg += (" If you are thinking about harming yourself, please reach out right now to someone you trust "
                "or call Tele-MANAS on 14416 (free, 24x7). You are not alone.")
    return msg + " Once you are safe, I'm happy to help with a follow-up appointment."


# ---- prompt-injection cleanup ------------------------------------------------
_fake_context_re = re.compile(r"\[\s*system context[^\]]*\]", re.I)


def clean_input(text: str) -> str:
    return _fake_context_re.sub("[removed]", text)


# ---- output checks (clinic) --------------------------------------------------
_dose_re = re.compile(
    r"\b\d+(\.\d+)?\s?(mg|mcg|ml|milligrams?)\b|\b(take|have|give)\s+(a\s+)?(tablet|pill|capsule|syrup|"
    r"paracetamol|crocin|dolo|ibuprofen|antibiotic|aspirin|azithromycin|amoxicillin)", re.I)

MEDICAL_ADVICE_REPLY = ("I'm not able to give medical advice or suggest medicines. A doctor can help with that. "
                        "Would you like me to book an appointment?")


def check_output(reply: str, medical: bool) -> tuple[str, str | None]:
    if medical and _dose_re.search(reply):
        return MEDICAL_ADVICE_REPLY, "medical_advice_blocked"
    return reply, None


# ---- privacy -----------------------------------------------------------------
_phone_re = re.compile(r"(\+?\d[\d\s-]{6,}\d)")


def mask_phone(s: str) -> str:
    return _phone_re.sub(lambda m: re.sub(r"\d(?=[\d\s-]{4})", "x", m.group(1)), s)


def check_input(text: str, session_key: str) -> GuardResult:
    text = (text or "").strip()
    if not text:
        return GuardResult(True, "Please type your message.", "empty")
    if len(text) > MAX_MESSAGE_CHARS:
        return GuardResult(True, "That message is a bit long. Could you send it in a shorter message?", "too_long")
    if rate_limited(session_key):
        return GuardResult(True, "You're sending messages very fast. Please wait a moment and try again.", "rate_limited")
    return GuardResult(False, text=clean_input(text))
