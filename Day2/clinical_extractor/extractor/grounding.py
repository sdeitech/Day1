"""Deterministic checks that an LLM-claimed value is really stated in the transcript.

The LLM is told not to infer. These checks enforce it in code: any field marked
`extracted` that fails a check is downgraded to `inferred`.
"""
from __future__ import annotations

import re
from datetime import date

_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
         "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
         "seventeen", "eighteen", "nineteen"]
_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august",
           "september", "october", "november", "december"]
_ORDINAL_SUFFIX = re.compile(r"\b(\d+)(st|nd|rd|th)\b")

# Words that state sex explicitly. Titles (Mr/Mrs) and pronouns (he/she) do NOT count.
_SEX_TERMS = {
    "male": {"male", "man", "boy", "gentleman"},
    "female": {"female", "woman", "girl", "lady"},
    "other": {"non binary", "nonbinary", "intersex"},
}


def normalize(text: str) -> str:
    text = _ORDINAL_SUFFIX.sub(r"\1", text.lower())
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return " ".join(text.split())


def contains(haystack: str, needle: str) -> bool:
    """Whole-word containment on normalized text."""
    n = normalize(needle)
    return bool(n) and f" {n} " in f" {normalize(haystack)} "


def number_to_words(n: int) -> str:
    if n < 20:
        return _ONES[n]
    if n < 100:
        return _TENS[n // 10] + ("" if n % 10 == 0 else " " + _ONES[n % 10])
    if n < 1000:
        rest = n % 100
        return _ONES[n // 100] + " hundred" + ("" if rest == 0 else " " + number_to_words(rest))
    return str(n)


def number_in(text: str, n: int) -> bool:
    return contains(text, str(n)) or (n < 1000 and contains(text, number_to_words(n)))


_SPEAKER_LABEL = re.compile(r"^\s*(doctor|dr|patient|pt|physician|nurse|attendant|relative)\s*[:\-]",
                            re.IGNORECASE | re.MULTILINE)


def strip_speaker_labels(text: str) -> str:
    """'Doctor:' / 'Patient:' line prefixes are formatting, not content."""
    return _SPEAKER_LABEL.sub(" ", text)


_TOKEN = re.compile(r"[A-Za-z0-9]+")


def _tokens(text: str) -> list[tuple[str, int, int]]:
    """Normalized word tokens with their character offsets in the original text,
    skipping 'Doctor:' / 'Patient:' speaker labels."""
    label_spans = [(m.start(), m.end()) for m in _SPEAKER_LABEL.finditer(text)]
    out = []
    for m in _TOKEN.finditer(text):
        if any(a <= m.start() < b for a, b in label_spans):
            continue
        tok = _ORDINAL_SUFFIX.sub(r"\1", m.group().lower())
        out.append((tok, m.start(), m.end()))
    return out


def find_span(evidence: str | None, transcript: str) -> tuple[int, int] | None:
    """Character span [start, end) of the evidence quote inside the original transcript."""
    if not evidence:
        return None
    ev = [t for t, _, _ in _tokens(evidence)]
    tr = _tokens(transcript)
    if not ev:
        return None
    words = [t for t, _, _ in tr]
    for i in range(len(words) - len(ev) + 1):
        if words[i:i + len(ev)] == ev:
            return tr[i][1], tr[i + len(ev) - 1][2]
    return None


def evidence_in_transcript(evidence: str | None, transcript: str) -> bool:
    if not evidence or len(normalize(evidence)) < 2:
        return False
    return contains(strip_speaker_labels(transcript), strip_speaker_labels(evidence))


def numbers_grounded(value: str, evidence: str) -> bool:
    """Every standalone number in the value must appear in the evidence (digits or words).
    Digits inside a word (e.g. 'HbA1c', 'B12') are part of a name, not a number."""
    numbers = [t for t in normalize(value).split() if t.isdigit()]
    return all(number_in(evidence, int(n)) for n in numbers)


def date_grounded(value: str, evidence: str) -> bool:
    """Day, month and year of an ISO date must all be stated - no assumed year."""
    try:
        d = date.fromisoformat(value)
    except ValueError:
        return False
    month = _MONTHS[d.month - 1]
    month_ok = contains(evidence, month) or contains(evidence, month[:3]) or number_in(evidence, d.month)
    return number_in(evidence, d.day) and month_ok and number_in(evidence, d.year)


def sex_grounded(value: str, evidence: str) -> bool:
    terms = _SEX_TERMS.get(value.strip().lower())
    return bool(terms) and any(contains(evidence, t) for t in terms)


def check_field(field: str, value: str | None, evidence: str | None, transcript: str) -> str | None:
    """Return a reason string if an 'extracted' value is NOT grounded, else None."""
    if value is None or not value.strip():
        return "status 'extracted' but value is empty"
    if not evidence_in_transcript(evidence, transcript):
        return "evidence quote not found verbatim in transcript"
    assert evidence is not None

    if field == "sex":
        if not sex_grounded(value, evidence):
            return "sex not explicitly stated (titles/pronouns do not count)"
    elif field == "follow_up_date":
        if not date_grounded(value, evidence):
            return "follow-up date not stated as a full calendar date (day, month, year)"
    elif field in ("patient_name", "patient_id", "name"):
        if not contains(evidence, value):
            return f"value '{value}' does not appear in its evidence"
    elif not numbers_grounded(value, evidence):
        return f"number(s) in '{value}' do not appear in evidence (computed/derived?)"
    return None
