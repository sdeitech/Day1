"""The extraction engine: turns the LLM's raw answer into data you can trust.

The LLM only proposes, for each field: a value + the exact quote it came from.
This module (plain Python, no AI) then
  1. finds the quote in the source text          -> start / end position
  2. checks the value against the quote          -> extracted or inferred
  3. applies the field's rules (range, format)   -> or rejects the value
  4. fills everything else with null             -> missing

Positions are Python slice positions: source_text[start:end] is exactly the quote.
"""
import calendar
import hashlib
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from dataclasses import field as dc_field
from datetime import date, datetime, timedelta

from typing_extensions import TypedDict

EXTRACTED, INFERRED, MISSING = "extracted", "inferred", "missing"


class FieldValue(TypedDict, total=False):
    """What the LLM submits for one field."""
    field: str
    item: int | None
    value: str | int | float | bool | None
    quote: str | None
    status: str | None
    reason: str | None


@dataclass(frozen=True)
class Field:
    """One field of the schema and its rules.

    Names: "age" (plain), "vitals.bp_systolic" (nested), "history[]" (list),
    "medications[].dose" (list of objects).
    """
    name: str
    kind: str = "text"        # text | number | integer | yes_no | choice | phone | email | pincode | date
    required: bool = False
    verbatim: bool = False    # True: the value itself must be in the text, it may never be worked out
    help: str = ""
    min: float = 0
    max: float = 1_000_000
    unit: str = ""            # "kg" or "years": switches on the unit checks
    words: dict = dc_field(default_factory=dict)  # yes_no / choice: value -> words that literally say it

    @property
    def is_list(self) -> bool:
        return "[]" in self.name

    @property
    def group(self) -> str:
        return self.name.split("[]")[0]


class Problem(Exception):
    """The value cannot be accepted. The message goes back to the LLM so it can fix it."""


# ---- finding text --------------------------------------------------------------------
def words_of(text: str) -> list[tuple[str, int, int]]:
    """Split into (word, start, end), ignoring case, spaces and punctuation.

    "500mg" and "500 mg" give the same words, so small formatting differences
    between the LLM's quote and the source don't matter. Works for Hindi too.
    """
    result, start, kind = [], 0, None
    for i, ch in enumerate(text + " "):
        category = unicodedata.category(ch)[0]
        now = "digit" if category == "N" else "letter" if category in "LM" or ch == "‍" else None
        if now != kind:
            if kind:
                result.append((text[start:i].casefold(), start, i))
            start, kind = i, now
    return result


def find_all(needle: str, haystack: str) -> list[tuple[int, int]]:
    """Every place where `needle` occurs in `haystack` as whole words."""
    want = [w for w, _, _ in words_of(needle)]
    have = words_of(haystack)
    if not want:
        return []
    return [(have[i][1], have[i + len(want) - 1][2])
            for i in range(len(have) - len(want) + 1)
            if [w for w, _, _ in have[i:i + len(want)]] == want]


_NUMBER = r"(?:\d{1,3}(?:,\d{2,3})*,\d{3}|\d+)(?:\.\d+)?"  # 1200, 1,200, 1,00,000, 8.5
NUMBER = re.compile(rf"(?<![\d.]){_NUMBER}(?!\d)")


def to_number(text: str) -> float:
    return float(text.replace(",", ""))


def find_digits(digits: str, text: str, prefix: str = "") -> list[tuple[int, int]]:
    """Find "9876543210" even when it is written as "98765 43210"."""
    pattern = rf"(?<!\d){prefix}" + r"[\s,.\-]*".join(digits) + r"(?!\d)"
    return [m.span() for m in re.finditer(pattern, text)]


def first(spans: list) -> tuple[int, int] | None:
    return spans[0] if spans else None


# ---- checks per kind of field -----------------------------------------------------------
@dataclass
class Evidence:
    quote: str
    after: str   # the text just after the quote
    today: date  # the day the conversation took place
    text: str    # the whole source text


# Each check returns (clean value, where the value literally is inside the quote or None, note or None).
Checked = tuple[object, tuple[int, int] | None, str | None]


def check_text(f: Field, value, ev: Evidence) -> Checked:
    text = " ".join("".join(c for c in str(value) if c.isprintable() or c.isspace()).split())
    if not text:
        raise Problem("the value is empty")
    if len(text) > 300:
        raise Problem("the value is too long (max 300 characters)")
    if f.name.endswith("_city") and any(c.isdigit() for c in text):
        raise Problem(f"'{text}' does not look like a city name; submit null if the real city is not in the text")
    return text, first(find_all(text, ev.quote)), None


def check_email(f: Field, value, ev: Evidence) -> Checked:
    email = re.sub(r"\s+at\s+", "@", str(value).strip().lower())
    email = re.sub(r"\s+dot\s+", ".", email)
    if not re.fullmatch(r"[a-z0-9._%+\-]+@[a-z0-9\-]+(\.[a-z0-9\-]+)*\.[a-z]{2,}", email):
        raise Problem(f"'{value}' is not a valid email address")
    # Speech-to-text often writes "raj at gmail dot com" or "raj at gmail.com".
    for spoken in (email, email.replace("@", " at "), email.replace("@", " at ").replace(".", " dot ")):
        if spans := find_all(spoken, ev.quote):
            return email, spans[0], None
    return email, None, None


def check_phone(f: Field, value, ev: Evidence) -> Checked:
    digits = re.sub(r"^(?:91|0)(?=\d{10}$)", "", re.sub(r"\D", "", str(value)))
    if not re.fullmatch(r"[6-9]\d{9}", digits):
        raise Problem(f"'{value}' is not a valid 10-digit Indian mobile number; submit null if the text has no valid one")
    return digits, first(find_digits(digits, ev.quote, r"(?:\+?91[\s\-]*|0)?")), None


def check_pincode(f: Field, value, ev: Evidence) -> Checked:
    digits = re.sub(r"\D", "", str(value))
    if not re.fullmatch(r"[1-9]\d{5}", digits):
        raise Problem(f"'{value}' is not a valid 6-digit pincode")
    return digits, first(find_digits(digits, ev.quote)), None


KG_PER_UNIT = {name: kg for kg, names in {
    1: ("kg", "kgs", "kilo", "kilos", "kilogram", "kilograms"),
    1000: ("ton", "tons", "tonne", "tonnes", "mt", "टन"),
    100: ("quintal", "quintals"),
    0.453592: ("lb", "lbs", "pound", "pounds"),
}.items() for name in names}
WEIGHT = re.compile(rf"(?<![\d.])({_NUMBER})[\s\-]*(?:metric\s+)?("
                    + "|".join(sorted(KG_PER_UNIT, key=len, reverse=True)) + r")(?!\w)", re.IGNORECASE)
# "500 kg each" / "500 kg per pallet", but not "1,200 kg, each carton is ..."
PER_PACKAGE = re.compile(r"\s*[a-z]*\s+(?:each|per|apiece)\b", re.IGNORECASE)
MONTHS_OLD = re.compile(r"(\d+)[\s\-]*(?:months?|mahin\w*|महीन\w*)", re.IGNORECASE)


def check_number(f: Field, value, ev: Evidence) -> Checked:
    try:
        number = to_number(str(value).strip())
    except ValueError:
        raise Problem(f"'{value}' is not a plain number")
    if not f.min <= number <= f.max:
        raise Problem(f"{number:g} is outside the allowed range {f.min:g} to {f.max:g}")
    if f.kind == "integer" and number != int(number):
        raise Problem(f"{number:g} must be a whole number")
    clean = int(number) if number == int(number) else number
    said = list(NUMBER.finditer(ev.quote))
    span = next((m.span() for m in said if to_number(m.group()) == number), None)

    if f.unit == "kg":
        if span and PER_PACKAGE.match((ev.quote + ev.after)[span[1]:]):
            raise Problem("this looks like the weight of ONE package; give the total weight, or null if it can't be worked out")
        weights = [(m, to_number(m.group(1)), KG_PER_UNIT[m.group(2).lower()]) for m in WEIGHT.finditer(ev.quote)]
        for m, amount, kg in weights:
            if abs(amount * kg - number) <= 0.01 * number:
                return (clean, m.span(1), None) if kg == 1 else \
                    (clean, None, f"converted: {amount:g} {m.group(2)} × {kg:g} = {clean:,} kg")
        if len(weights) == 1:  # "80 drums ... 200 kg each": the total is right if the count is in the text too
            m, amount, kg = weights[0]
            count = number / (amount * kg) if amount else 0
            if PER_PACKAGE.match((ev.quote + ev.after)[m.end(1):]) \
                    and any(to_number(n.group()) == count for n in NUMBER.finditer(ev.text)):
                return clean, None, f"calculated: {count:g} × {amount * kg:g} kg = {clean:,} kg"
        if len(weights) == 1 and len(said) == 1:
            raise Problem(f"'{m.group()}' is {amount * kg:g} kg, not {number:g}")
        if span:
            return clean, None, "no unit next to this number, assumed kg"

    if f.unit == "years" and (m := MONTHS_OLD.search(ev.quote)) \
            and not re.search(r"year|saal|साल", ev.quote, re.IGNORECASE):
        years = round(int(m.group(1)) / 12, 2)
        if abs(years - number) > 0.1:
            raise Problem(f"age is in years: '{m.group()}' is {years:g}")
        return clean, None, f"converted: {m.group()} = {clean:g} years"

    if len(said) == 1 and not span:
        raise Problem(f"the quote says {said[0].group()}, not {number:g}")
    return clean, span, None


def check_choice(f: Field, value, ev: Evidence) -> Checked:
    wanted = str(value).strip().lower()
    if f.kind == "yes_no":
        wanted = {"true": "yes", "false": "no"}.get(wanted, wanted)
    if wanted not in f.words:
        raise Problem(f"'{value}' must be one of: {', '.join(f.words)}")
    hits = [(choice, span) for choice, terms in f.words.items() for term in terms
            for span in find_all(term, ev.quote)]
    # "not hazardous" also contains "hazardous": the longest match is what was really said
    said = max(hits, key=lambda h: h[1][1] - h[1][0], default=(None, None))
    if f.kind == "yes_no" and said[0] and said[0] != wanted:
        raise Problem(f"the quote '{ev.quote[:80]}' says {said[0]}, not {wanted}")
    literal = said[1] if said[0] == wanted else next((s for c, s in hits if c == wanted), None)
    return (wanted == "yes" if f.kind == "yes_no" else wanted), literal, None


MONTHS = {name.lower(): i for i in range(1, 13)
          for name in (calendar.month_name[i], calendar.month_abbr[i])} | {"sept": 9}
_MONTH = "(" + "|".join(sorted(MONTHS, key=len, reverse=True)) + r")\b\.?"
_DAY = r"(\d{1,2})(?:st|nd|rd|th)?"
DATE_FORMATS = [  # (pattern, order of the groups)
    (re.compile(r"(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)"), "ymd"),
    (re.compile(r"(?<!\d)(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})(?!\d)"), "dmy"),  # Indian order
    (re.compile(rf"(?<!\d){_DAY}\s+(?:of\s+)?{_MONTH}(?:,?\s*(\d{{4}}))?", re.IGNORECASE), "dmy"),
    (re.compile(rf"\b{_MONTH}\s+{_DAY}(?!\d)(?:,?\s*(\d{{4}}))?", re.IGNORECASE), "mdy"),
]
VAGUE = re.compile(r"\b(?:early|mid|late|end|beginning|around|sometime|next month|this month|next week|this week)\b",
                   re.IGNORECASE)
RELATIVE = re.compile(r"(?<!\d)(\d{1,3})\s*(days?|din|दिन|weeks?|haft\w+|हफ्त\w+)(?!\w)", re.IGNORECASE)


def dates_in(text: str, today: date) -> list[tuple[date, bool, tuple[int, int]]]:
    """Dates written out in the text: (date, was the year said?, position)."""
    found = []
    for pattern, order in DATE_FORMATS:
        for m in pattern.finditer(text):
            part = dict(zip(order, m.groups()))
            month = MONTHS.get(part["m"].lower()) or int(part["m"])
            try:
                day = date(int(part["y"] or today.year), month, int(part["d"]))
                if not part["y"] and day < today:
                    day = day.replace(year=today.year + 1)
            except ValueError:  # e.g. 31 February
                continue
            found.append((day, bool(part["y"]), m.span()))
    return found


def next_period(unit: str, today: date) -> tuple[date, date]:
    """First and last day of next week (Monday to Sunday) or next month."""
    if unit == "week":
        monday = today + timedelta(days=7 - today.weekday())
        return monday, monday + timedelta(days=6)
    first_day = today.replace(day=1) + timedelta(days=calendar.monthrange(today.year, today.month)[1])
    return first_day, first_day.replace(day=calendar.monthrange(first_day.year, first_day.month)[1])


def check_date(f: Field, value, ev: Evidence) -> Checked:
    try:
        days = [datetime.strptime(p.strip(), "%Y-%m-%d").date() for p in str(value).split("/")]
    except ValueError:
        raise Problem(f"'{value}' is not YYYY-MM-DD (or YYYY-MM-DD/YYYY-MM-DD for an approximate period)")
    if len(days) > 2 or days != sorted(days) or (days[-1] - days[0]).days > 62:
        raise Problem("a period must be start/end, in order, and at most two months long")
    if days[0] < ev.today:
        raise Problem(f"{days[0]} is before the conversation date {ev.today}")
    clean = "/".join(d.isoformat() for d in days)
    if m := re.search(r"\bnext (week|month)\b", ev.quote, re.IGNORECASE):
        low, high = next_period(m.group(1).lower(), ev.today)
        if not low <= days[0] <= days[-1] <= high:
            raise Problem(f"'{m.group()}' is {low}/{high}, {clean} is outside of it")
    if len(days) == 2:
        return clean, None, "the text gives a period, not an exact date"

    written = dates_in(ev.quote, ev.today)
    for day, has_year, span in written:
        if day == days[0]:
            return (clean, span, None) if has_year else (clean, None, "year not said, the next one is assumed")
    if len(written) == 1:
        raise Problem(f"the quote says {written[0][0]}, not {clean}")
    if len(NUMBER.findall(ev.quote)) == 1 and (m := RELATIVE.search(ev.quote)):
        days_each = 1 if m.group(2).lower().startswith(("day", "din", "दिन")) else 7
        expected = ev.today + timedelta(days=int(m.group(1)) * days_each)
        if days[0] != expected:
            raise Problem(f"'{m.group()}' from {ev.today} is {expected}, not {clean}")
        return clean, None, f"{m.group()} after {ev.today}"
    if not NUMBER.search(ev.quote) and (m := VAGUE.search(ev.quote)):
        raise Problem(f"'{m.group()}' is not an exact date; submit the period as YYYY-MM-DD/YYYY-MM-DD")
    return clean, None, None


CHECKS: dict[str, Callable[[Field, object, Evidence], Checked]] = {
    "text": check_text, "email": check_email, "phone": check_phone, "pincode": check_pincode,
    "number": check_number, "integer": check_number,
    "yes_no": check_choice, "choice": check_choice, "date": check_date,
}


# ---- one field -------------------------------------------------------------------------
def verify(f: Field, raw: dict, text: str, today: date, anchor: int | None) -> dict:
    """Check one submitted field. Returns value, status, quote and position, or raises Problem."""
    quote = str(raw.get("quote") or "").strip()
    if not quote:
        raise Problem("no quote given; every value needs the exact words it came from")
    places = find_all(quote, text)
    if not places:
        raise Problem(f"the quote '{quote[:80]}' is not in the text; copy one continuous piece exactly, or submit null")
    # Said more than once ("500 mg" for two medicines)? Take the one that follows this item's name.
    place = places[0] if anchor is None else min(places, key=lambda p: (p[0] < anchor, abs(p[0] - anchor)))
    start, end = place

    value, literal, note = CHECKS[f.kind](f, raw["value"], Evidence(text[start:end], text[end:end + 25], today, text))
    if f.verbatim and not literal:
        raise Problem(f"'{value}' is not literally in the quote. This field may not be guessed, translated or "
                      "corrected: copy it as written, or submit null")

    status = EXTRACTED if literal else INFERRED
    if literal:  # point at the value itself rather than at the whole quote
        start, end = start + literal[0], start + literal[1]
        places = find_all(text[start:end], text)
        # For names, cities etc. the LLM may doubt whether the word belongs to this field ("Karan S." is the customer?)
        if f.verbatim and str(raw.get("status")).lower() == INFERRED:
            status = INFERRED
    reason = note or _short(raw.get("reason")) or (
        "the words are in the text, but may not belong to this field" if literal
        else "worked out from the quote, not said word for word")
    return {"value": value, "status": status, "quote": text[start:end], "start": start, "end": end,
            "occurrences": len(places), "reason": reason if status == INFERRED else None}


def _empty(reason: str | None = None) -> dict:
    return {"value": None, "status": MISSING, "quote": None, "start": None, "end": None,
            "occurrences": 0, "reason": reason}


def _short(reason) -> str | None:
    return str(reason or "").strip()[:200] or None


# ---- the whole document --------------------------------------------------------------------
def run(fields: list[Field], submitted: list[dict], source: dict, conversation_date: str,
        cross_check: Callable[[dict[str, dict]], list[tuple[str, str]]] | None = None) -> dict:
    """Turn the LLM's submission into the final result: every field, with status and position."""
    text, today = source["text"], date.fromisoformat(conversation_date)
    by_name = {f.name: f for f in fields}
    problems: list[dict] = []

    # Group what was submitted: {"age": {0: raw}, "medications[].dose": {1: raw, 2: raw}}
    raw_by_name: dict[str, dict[int, dict]] = {}
    for raw in submitted:
        name = raw.get("field") or ""
        if name not in by_name:
            problems.append({"field": name, "item": raw.get("item"), "problem": "unknown field, it was ignored"})
            continue
        item = int(raw.get("item") or 1) if by_name[name].is_list else 0
        raw_by_name.setdefault(name, {})[item] = raw

    accepted: dict[tuple[str, int], dict] = {}
    anchors: dict[tuple[str, int], int] = {}  # where each list item is first mentioned
    for f in fields:
        for item, raw in raw_by_name.get(f.name, {}).items():
            if str(raw.get("value")).strip().lower() in ("", "none", "null", "n/a", "unknown"):
                accepted[f.name, item] = _empty(_short(raw.get("reason")))
                continue
            try:
                row = verify(f, raw, text, today, anchors.get((f.group, item)))
                accepted[f.name, item] = row
                anchors.setdefault((f.group, item), row["start"])
            except Problem as exc:
                accepted[f.name, item] = _empty(f"rejected '{str(raw['value'])[:60]}': {exc}")
                problems.append({"field": f.name, "item": item or None, "problem": str(exc)})

    # Rules that involve two fields, e.g. upper BP > lower BP.
    if cross_check:
        found = {name: row for (name, item), row in accepted.items() if item == 0 and row["value"] is not None}
        for name, message in cross_check(found):
            accepted[name, 0] = _empty(f"rejected '{found[name]['value']}': {message}")
            problems.append({"field": name, "item": None, "problem": message})

    rows, record = _assemble(fields, accepted)
    for row in rows:
        row["audio_from"], row["audio_to"] = _audio_time(row, source.get("segments") or [])
    return {"record": record, "fields": rows, "problems": problems,
            "inferred": [{k: r[k] for k in ("field", "value", "quote", "start", "end", "reason")}
                         for r in rows if r["status"] == INFERRED],
            "missing_required": [r["field"] for r in rows if r["required"] and r["status"] == MISSING]}


def _assemble(fields: list[Field], accepted: dict[tuple[str, int], dict]) -> tuple[list[dict], dict]:
    """All fields in schema order as flat rows, plus the same data as a nested record."""
    rows, record = [], {}

    def add(f: Field, path: str, row: dict) -> object:
        rows.append({"field": path, "required": f.required, **row})
        return row["value"]

    for f in fields:
        if not f.is_list:
            *parents, leaf = f.name.split(".")
            target = record
            for parent in parents:
                target = target.setdefault(parent, {})
            target[leaf] = add(f, f.name, accepted.get((f.name, 0)) or _empty())
            continue
        if f.group in record:  # this list was already handled together with its first field
            continue
        members = [m for m in fields if m.is_list and m.group == f.group]
        names = {m.name for m in members}
        # Items without a single value are dropped; the rest are numbered from 0, like in the JSON.
        items = sorted({i for (name, i), row in accepted.items() if name in names and row["value"] is not None})
        record[f.group] = []
        if not items:  # an empty list is fine: no medicines prescribed is not a missing required field
            why = next((row["reason"] for (name, _), row in accepted.items() if name in names and row["reason"]), None)
            rows.append({"field": f"{f.group}[]", "required": False, **_empty(why)})
        for index, item in enumerate(items):
            path = f"{f.group}[{index}]"
            entry = {m.name.partition("[]")[2]: add(m, path + m.name.partition("[]")[2],
                                                    accepted.get((m.name, item)) or _empty()) for m in members}
            record[f.group].append(entry[""] if "" in entry else {k.lstrip("."): v for k, v in entry.items()})
    return rows, record


def _audio_time(row: dict, segments: list[dict]) -> tuple[float | None, float | None]:
    """Which seconds of the recording the quote comes from (audio input only)."""
    if row["start"] is None:
        return None, None
    hits = [s for s in segments if s["start"] < row["end"] and s["end"] > row["start"]]
    return (hits[0]["from_sec"], hits[-1]["to_sec"]) if hits else (None, None)


# ---- used by the servers ---------------------------------------------------------------------
def describe(fields: list[Field]) -> str:
    """The schema as text for the LLM."""
    lines = []
    for f in fields:
        notes = [" | ".join(f.words) or f.kind]
        if f.required:
            notes.append("REQUIRED")
        if f.verbatim:
            notes.append("copy as written, never infer")
        lines.append(f"- {f.name} ({'; '.join(notes)})" + (f": {f.help}" if f.help else ""))
    return "\n".join(lines)


def to_saved(result: dict, source: dict, conversation_date: str) -> dict:
    """What is written to disk: the data, the evidence, and the text that the positions refer to."""
    return {
        "complete": not result["missing_required"],
        "missing_required": result["missing_required"],
        "saved_at": datetime.now().isoformat(timespec="seconds"),
        "conversation_date": conversation_date,
        "record": result["record"],
        "inferred": result["inferred"],
        "fields": result["fields"],
        "source": {**source, "sha256": hashlib.sha256(source["text"].encode("utf-8")).hexdigest()},
    }
