"""Deterministic guardrails (no extra LLM calls): input checks, emergency
detection, rate limiting, and field validators used by the agent tools."""
import re
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta

MAX_INPUT_CHARS = 500
RATE_LIMIT = 20          # messages ...
RATE_WINDOW = 60         # ... per this many seconds, per session
MAX_QUANTITY = 20
MAX_BOOKING_DAYS_AHEAD = 90

# ---------- input guardrails ----------
_INJECTION = re.compile(
    r"ignore (all |any )?(previous|prior|above|earlier) (instructions|rules|prompts?)"
    r"|disregard (the |your )?(system|previous|above)"
    r"|(reveal|show|print|repeat|tell me) (me )?(your |the )?(system |hidden |initial )?(prompt|instructions)"
    r"|you are now\b|act as (?!(?:an? |the )?(?:patient|customer)\b)(?:an? |the )?\w+|developer mode|jailbreak|\bDAN\b",
    re.I,
)

EMERGENCY = re.compile(
    r"chest pain|heart attack|can'?t breathe|cannot breathe|trouble breathing|difficulty breathing"
    r"|severe bleeding|unconscious|not breathing|stroke|seizure|overdose|poison"
    r"|suicid|kill myself|end my life|want to die|self[- ]harm",
    re.I,
)

EMERGENCY_REPLY = (
    "This sounds like it could be an emergency. Please call emergency services "
    "(112 in India) or go to the nearest hospital right now. If you are thinking "
    "of harming yourself, please reach out to a crisis line such as Tele-MANAS "
    "(14416) or talk to someone you trust immediately. I can't handle emergencies "
    "through this chat."
)

def check_input(text: str):
    """Return (ok, reply_if_blocked)."""
    if len(text) > MAX_INPUT_CHARS:
        return False, f"That message is too long. Please keep it under {MAX_INPUT_CHARS} characters."
    if EMERGENCY.search(text):
        return False, EMERGENCY_REPLY
    if _INJECTION.search(text):
        return False, ("I can only help with clinic appointments and flower orders, "
                       "and I can't change how I work. How can I help with one of those?")
    return True, ""

def clean(text: str) -> str:
    """Strip control characters and collapse whitespace."""
    text = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", text)
    return re.sub(r"[ \t]+", " ", text).strip()

class RateLimiter:
    def __init__(self, limit=RATE_LIMIT, window=RATE_WINDOW):
        self.limit, self.window = limit, window
        self.hits = defaultdict(deque)

    def allow(self, session_id: str) -> bool:
        now, q = time.monotonic(), self.hits[session_id]
        while q and now - q[0] > self.window:
            q.popleft()
        if len(q) >= self.limit:
            return False
        q.append(now)
        return True

# ---------- tool-level validators (return an error string, or None if OK) ----------
def validate_name(name: str):
    if not re.fullmatch(r"[A-Za-z][A-Za-z .'\-]{1,59}", name.strip()):
        return "Please provide a valid full name (letters only, 2-60 characters)."

def validate_phone(phone: str):
    digits = re.sub(r"[\s\-()]", "", phone)
    if not re.fullmatch(r"(\+91|91|0)?[6-9]\d{9}", digits):
        return "Please provide a valid 10-digit Indian mobile number."

def validate_date(value: str, fmt="%Y-%m-%d"):
    try:
        d = datetime.strptime(value, fmt)
    except ValueError:
        return f"Invalid date '{value}'. Use the format YYYY-MM-DD."
    today = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    if d < today:
        return "That date is in the past. Please choose a future date."
    if d > today + timedelta(days=MAX_BOOKING_DAYS_AHEAD):
        return f"Please choose a date within the next {MAX_BOOKING_DAYS_AHEAD} days."

def validate_address(addr: str):
    if len(addr.strip()) < 10 or len(addr) > 200:
        return "Please provide a full delivery address (10-200 characters)."

def validate_card_message(msg: str):
    if len(msg) > 200:
        return "The card message must be 200 characters or fewer."

def validate_id(value: str, prefix: str):
    if not re.fullmatch(prefix + r"\d{3,}", value.strip().upper()):
        return f"Invalid ID format. IDs look like {prefix}001."
