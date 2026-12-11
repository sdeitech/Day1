"""Regex/heuristic entity extraction used by the offline agent."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, timedelta

from app.services.common import normalize_time

STOPWORDS = {
    "a", "an", "the", "to", "for", "of", "and", "or", "in", "on", "at", "by", "with", "my", "me", "i", "i'd",
    "i'm", "im", "is", "it", "be", "can", "could", "would", "like", "want", "please", "some", "any", "you",
    "your", "what", "which", "this", "that", "do", "does", "have", "has", "get", "need", "from", "are", "am",
    "we", "our", "us", "up", "its", "it's", "just", "also", "hi", "hello", "hey", "there", "will", "should",
    "an", "as", "so", "if", "into", "about", "all", "one", "new",
}
WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
NUMBER_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8,
                "nine": 9, "ten": 10, "eleven": 11, "twelve": 12}

_NAME_BAD_FIRST = {
    "looking", "interested", "trying", "hoping", "going", "not", "a", "an", "the", "here", "just", "so", "very",
    "also", "calling", "wondering", "new", "back", "available", "free", "good", "fine", "ok", "okay", "sorry",
    "booking", "ordering", "planning", "after", "in", "at", "on", "from", "to", "with", "your", "sending",
    "dr", "doctor", "glad", "happy", "ready", "sure", "afraid", "currently", "still", "really", "able",
}
_NAME_STOP = {
    "and", "to", "for", "on", "at", "i", "im", "i'm", "i'd", "want", "would", "like", "please", "need", "with",
    "from", "tomorrow", "today", "book", "order", "my", "the", "a", "is", "this", "here", "but", "can", "could",
    "will", "who", "whose", "phone", "number", "via", "or", "by", "in",
}
_RELATION_WORDS = {"mom", "mum", "mother", "dad", "father", "wife", "husband", "sister", "brother", "friend",
                   "grandma", "grandmother", "grandpa", "partner", "girlfriend", "boyfriend", "son", "daughter"}

_ISO_RE = re.compile(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b")
_TIME_AMPM_RE = re.compile(r"\b(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?\s?m\b\.?", re.I)
_TIME_24_RE = re.compile(r"\b([01]?\d|2[0-3]):([0-5]\d)\b")
_NOON_RE = re.compile(r"\b(noon|midday)\b", re.I)
_REL_RE = re.compile(r"\b(day after tomorrow|tomorrow|today|tonight)\b", re.I)
_WEEKDAY_RE = re.compile(r"\b(?:(next|this|on)\s+)?(" + "|".join(WEEKDAYS) + r")\b", re.I)
_PHONE_RE = re.compile(r"(?<![\w-])(\+?\d[\d\s().-]{6,}\d)(?![\w-])")
_STREET = (r"street|st|avenue|ave|road|rd|lane|ln|boulevard|blvd|drive|dr|court|ct|way|place|pl|terrace|"
           r"crescent|close|parkway|pkwy|highway|hwy|square|sq")
# words between the house number and the street suffix: no bare numbers and no linking words
_ADDR_WORD = r"(?:(?!(?:to|for|on|at|the|of|and|with|deliver\w*|send|order\w*|by)\b|\d+\b)[A-Za-z0-9.'-]+\s+)"
_CITY = (r"(?!(?:my|i|i'm|i'd|please|and|name|thanks|thank|deliver\w*|for|on|at|with|it|the|order)\b)"
         r"[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,3}?")
_ADDRESS_CITY_RE = re.compile(
    r"\b(\d{1,5}\s+" + _ADDR_WORD + r"{0,5}?(?:" + _STREET + r")\b\.?\s*,\s*" + _CITY + ")"
    r"(?=\s+(?:on|at|by|for|with|tomorrow|today|and|please|to|deliver\w*)\b|\s*[.;!?]|\s*,|\s*$)", re.I)
_ADDRESS_RE = re.compile(r"\b(\d{1,5}\s+" + _ADDR_WORD + r"{0,5}?(?:" + _STREET + r")\b\.?)", re.I)
_DELIVER_TO_RE = re.compile(
    r"\b(?:deliver(?:ed)?\s+to|ship\s+to|address\s*(?:is|:))\s+(.+?)(?=\s+(?:on|by|for|with|tomorrow|today)\b|[;!?]|$)",
    re.I)
_QUOTED_RE = re.compile(r"[\"“]([^\"”]{1,200})[\"”]")
_GIFT_RE = re.compile(
    r"\b(?:gift\s+message|card\s+message|message\s+on\s+the\s+card|card\s+(?:should\s+)?(?:say|read)s?|"
    r"note\s+saying|message\s+saying)\s*(?:to|is|should\s+be|saying|that\s+says|:)?\s*(.+)$", re.I)
_REASON_RE = re.compile(
    r"\b(?:reason(?:\s+is)?|because(?:\s+of)?|regarding|about|for\s+(?:a|an|my))\s*:?\s+([A-Za-z][^.;!?\"]*)", re.I)
_QTY_EXPLICIT_RE = re.compile(r"\b(?:qty|quantity)\s*(?:of|:|=|is)?\s*(\d{1,3})\b|\bx\s?(\d{1,3})\b", re.I)
_QTY_RE = re.compile(r"\b(\d{1,3})\s*(?:x\s+)?(?!(?:st|nd|rd|th|am|pm)\b)[A-Za-z]", re.I)
_QTY_WORD_RE = re.compile(r"\b(" + "|".join(NUMBER_WORDS) + r")\b(?=\s+[A-Za-z])", re.I)
_NAME_PATTERNS = [
    re.compile(r"\b(?:my name is|my name's|name is|name:|under the name(?: of)?|call me)\s+([A-Za-z][A-Za-z'-]*(?:\s+[A-Za-z][A-Za-z'-]*){0,3})", re.I),
    re.compile(r"\b(?:[Ii] am|[Ii]'m|[Tt]his is|[Ii]t's)\s+([A-Z][A-Za-z'-]*(?:\s+[A-Z][A-Za-z'-]*){0,2})"),
]
_FOR_NAME_RE = re.compile(r"\bfor\s+([A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+){0,2})")


def stem(word: str) -> str:
    word = word.lower()
    if len(word) > 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


def tokenize(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+(?:'[a-z]+)?", (text or "").lower())


def stems(text: str) -> set[str]:
    return {stem(t) for t in tokenize(text) if t not in STOPWORDS and len(t) > 1}


@dataclass
class Entities:
    refs: list[str] = field(default_factory=list)
    date: str | None = None
    time: str | None = None
    phone: str | None = None
    address: str | None = None
    quantity: int | None = None
    name: str | None = None
    gift_message: str | None = None
    reason: str | None = None
    remainder: str = ""


def _cut(text: str, start: int, end: int) -> str:
    return text[:start] + " " + text[end:]


def _remove(pattern: re.Pattern, text: str) -> str:
    return pattern.sub(" ", text)


def parse_date(text: str, today: date) -> tuple[str | None, str]:
    """Return (ISO date, text with the date expressions removed)."""
    found = None
    for m in _ISO_RE.finditer(text):
        try:
            found = found or date(int(m.group(1)), int(m.group(2)), int(m.group(3))).isoformat()
        except ValueError:
            continue
    text = _remove(_ISO_RE, text)
    if not found:
        m = _REL_RE.search(text)
        if m:
            word = m.group(1).lower()
            offset = 2 if word.startswith("day after") else 1 if word == "tomorrow" else 0
            found = (today + timedelta(days=offset)).isoformat()
            text = _cut(text, m.start(), m.end())
    if not found:
        m = _WEEKDAY_RE.search(text)
        if m:
            target = WEEKDAYS.index(m.group(2).lower())
            delta = (target - today.weekday()) % 7 or 7
            found = (today + timedelta(days=delta)).isoformat()
            text = _cut(text, m.start(), m.end())
    return found, text


def parse_time(text: str) -> tuple[str | None, str]:
    found = None
    m = _TIME_AMPM_RE.search(text)
    if m:
        found = normalize_time(f"{m.group(1)}:{m.group(2) or '00'} {m.group(3)}m")
        text = _cut(text, m.start(), m.end())
    if not found:
        m = _TIME_24_RE.search(text)
        if m:
            found = normalize_time(f"{m.group(1)}:{m.group(2)}")
            text = _cut(text, m.start(), m.end())
    if not found:
        m = _NOON_RE.search(text)
        if m:
            found = "12:00"
            text = _cut(text, m.start(), m.end())
    return found, text


def bare_time(text: str) -> str | None:
    """Interpret a reply like '3' or '10' as an hour (1-7 is read as afternoon)."""
    m = re.fullmatch(r"\s*(?:at\s+)?(\d{1,2})\s*(?:o'?clock)?\s*\.?\s*", text, re.I)
    if not m:
        return None
    hour = int(m.group(1))
    if 1 <= hour <= 7:
        hour += 12
    return normalize_time(str(hour))


def first_number(text: str) -> int | None:
    m = re.search(r"\b(\d{1,4})\b", text)
    if m:
        return int(m.group(1))
    m = re.search(r"\b(" + "|".join(NUMBER_WORDS) + r")\b", text, re.I)
    return NUMBER_WORDS[m.group(1).lower()] if m else None


def _trim_name(candidate: str, vocabulary: set[str]) -> str | None:
    words = candidate.split()
    if not words or words[0].lower() in _NAME_BAD_FIRST or words[0].lower() in _RELATION_WORDS:
        return None
    kept = []
    for w in words:
        lw = w.lower().strip(".,")
        if lw in _NAME_STOP or lw in WEEKDAYS:
            break
        kept.append(w.strip(".,"))
    kept = kept[:4]
    if not kept or all(w.lower() in vocabulary for w in kept):
        return None
    name = " ".join(kept)
    return name.title() if name.islower() else name


def extract_name(text: str, vocabulary: set[str]) -> str | None:
    for pattern in _NAME_PATTERNS:
        m = pattern.search(text)
        if m:
            name = _trim_name(m.group(1), vocabulary)
            if name:
                return name
    for m in _FOR_NAME_RE.finditer(text):
        name = _trim_name(m.group(1), vocabulary)
        if name and name.split()[0].lower() not in {"dr", "doctor"}:
            return name
    return None


def freeform_name(text: str) -> str | None:
    """Best-effort name from a direct answer such as 'Sam Lee' or "it's sam lee, thanks"."""
    s = re.sub(r"^\s*(?:my name is|my name's|name is|it's|it is|i am|i'm|this is|call me|under)\s+", "",
               text.strip(), flags=re.I)
    s = re.split(r"[,;.!?\d]", s, maxsplit=1)[0]
    words = []
    for w in s.split():
        if w.lower() in _NAME_STOP and words:
            break
        words.append(w)
    words = [w for w in words if re.fullmatch(r"[A-Za-z][A-Za-z'-]*", w)][:4]
    if not words:
        return None
    name = " ".join(words)
    return name.title() if name.islower() else name


def extract_entities(text: str, today: date, ref_prefixes: list[str], vocabulary: set[str] | None = None) -> Entities:
    vocabulary = vocabulary or set()
    ent = Entities()
    work = text

    if ref_prefixes:
        ref_re = re.compile(r"\b((?:" + "|".join(map(re.escape, ref_prefixes)) + r")-[A-Za-z0-9]{6})\b", re.I)
        ent.refs = [r.upper() for r in ref_re.findall(work)]
        work = _remove(ref_re, work)

    m = _QUOTED_RE.search(work)
    if m:
        ent.gift_message = m.group(1).strip()
        work = _cut(work, m.start(), m.end())
    m = _GIFT_RE.search(work)
    if m:
        if not ent.gift_message:
            ent.gift_message = m.group(1).strip(" .'\"") or None
        work = work[:m.start()]

    ent.date, work = parse_date(work, today)
    ent.time, work = parse_time(work)
    # a second pass catches a relative date that appeared after the time ("at 3pm tomorrow")
    if not ent.date:
        ent.date, work = parse_date(work, today)

    for m in _PHONE_RE.finditer(work):
        if len(re.sub(r"\D", "", m.group(1))) >= 7:
            ent.phone = m.group(1).strip()
            work = _cut(work, m.start(), m.end())
            break

    m = _ADDRESS_CITY_RE.search(work) or _ADDRESS_RE.search(work)
    if m:
        ent.address = re.sub(r"\s+", " ", m.group(1)).strip(" ,.")
        work = _cut(work, m.start(1), m.end(1))
    else:
        m = _DELIVER_TO_RE.search(work)
        if m and re.search(r"\d", m.group(1)):
            ent.address = m.group(1).strip(" ,.")
            work = _cut(work, m.start(1), m.end(1))

    m = _QTY_EXPLICIT_RE.search(work)
    if m:
        ent.quantity = int(m.group(1) or m.group(2))
    else:
        m = _QTY_RE.search(work)
        if m:
            ent.quantity = int(m.group(1))
        else:
            m = _QTY_WORD_RE.search(work)
            if m:
                ent.quantity = NUMBER_WORDS[m.group(1).lower()]

    m = _REASON_RE.search(work)
    if m:
        reason = re.split(r"\s+(?:with|on|at|and|tomorrow|today|please)\b", m.group(1).strip(), maxsplit=1)[0]
        reason = reason.strip(" ,")
        if reason and not re.search(r"\b(appointment|booking|order|table|reservation)\b", reason, re.I):
            ent.reason = reason

    ent.name = extract_name(text, vocabulary)
    ent.remainder = re.sub(r"\s+", " ", work).strip()
    return ent
