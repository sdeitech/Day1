import re
from typing import Literal, Optional
from pydantic import BaseModel
from config import get_llm

class Route(BaseModel):
    domain: Literal["clinic", "flower", "other"]

_classifier = get_llm(0).with_structured_output(Route)

# Cheap keyword hints that the user may be switching to the *other* domain.
_HINTS = {
    "clinic": re.compile(r"appointment|doctor|\bdr\b|clinic|slot|\bBK\d|dermat|checkup", re.I),
    "flower": re.compile(r"flower|bouquet|rose|lil(y|ies)|sunflower|orchid|gift|deliver|\bFL\d|order", re.I),
}

def route_message(text: str, current: Optional[str]) -> str:
    # Mid-conversation: stay in the current domain unless the message mentions the
    # other one. This skips an LLM round trip on most turns (names, phones, "yes"...).
    if current in _HINTS:
        other = "flower" if current == "clinic" else "clinic"
        if not _HINTS[other].search(text):
            return current
    prompt = f"""Classify the user's message into one domain:
- clinic: doctor appointments, availability, booking/cancelling a visit
- flower: flowers, bouquets, gifts, orders, delivery, tracking an order
- other: anything else (greetings, unrelated questions)

Current conversation domain: {current or "none"}.
If the message is a continuation (giving a name, phone, date, address, a
confirmation like 'yes', or an ID), keep the current domain.

Message: {text}"""
    return _classifier.invoke(prompt).domain
