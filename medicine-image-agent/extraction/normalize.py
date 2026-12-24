"""Schema-to-schema transformation: any provider's answer becomes the canonical schema, or is rejected.

Steps: read the JSON, map other field names to ours, convert amounts and dates, drop unknown fields,
then check types, formats and limits with the canonical model. Valid JSON is not trusted just because it parses.
"""

from __future__ import annotations

import calendar
import json
import re
from dataclasses import dataclass, field
from datetime import date, datetime

from pydantic import ValidationError

from ai.contracts import AIResponse
from ai.gateway import OutputRejected
from extraction.schemas import Canonical, Spec

SYMBOLS = {"₹": "INR", "rs": "INR", "rs.": "INR", "inr": "INR", "€": "EUR", "eur": "EUR", "£": "GBP", "gbp": "GBP",
           "usd": "USD", "us$": "USD", "aed": "AED"}
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
MONTHS = {m.lower(): i for i, m in enumerate(calendar.month_abbr) if m} | {m.lower(): i for i, m in enumerate(calendar.month_name) if m}


@dataclass
class Normalized:
    model: Canonical
    warnings: list[str] = field(default_factory=list)   # things a person may want to check
    dropped: list[str] = field(default_factory=list)    # fields the provider sent that we do not use
    completeness: float = 1.0
    confidence: dict = field(default_factory=dict)


def key(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(name).strip().lower()).strip("_")


def parse_json(text: str | None) -> dict:
    if not text or not text.strip():
        raise OutputRejected("empty_output", "The provider returned no content")
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError as error:
        raise OutputRejected("invalid_json", f"The answer is not valid JSON (line {error.lineno})") from None
    if not isinstance(data, dict):
        raise OutputRejected("invalid_json", "The answer is JSON but not an object")
    return data


def amount(raw, warnings: list, name: str):
    if raw is None or isinstance(raw, (int, float)):
        return raw
    text = str(raw).strip().lower()
    for symbol in sorted(SYMBOLS, key=len, reverse=True):
        text = text.replace(symbol, "")
    text = text.replace(",", "").replace(" ", "").replace("/-", "")
    try:
        return float(text)
    except ValueError:
        warnings.append(f"{name}: not a number")
        return raw  # left as it is, so the schema check reports it


def currency(raw, warnings: list):
    if raw is None:
        return None
    text = str(raw).strip()
    if text == "$":
        warnings.append("currency: '$' is ambiguous, read as USD")
        return "USD"
    return SYMBOLS.get(text.lower(), text.upper())


def day(raw, warnings: list, name: str, end_of_month: bool = False):
    """ISO, day-first numeric (Indian style), '5 Dec 2026', 'December 5, 2026', or month/year for expiry dates."""
    if raw is None or isinstance(raw, date):
        return raw
    text = str(raw).strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return text
    match = re.fullmatch(r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})", text)
    if match:
        d, m, y = (int(x) for x in match.groups())
        y += 2000 if y < 100 else 0
        if d <= 12 and m <= 12 and d != m:
            warnings.append(f"{name}: {text} could be day-first or month-first; read as day-first")
        try:
            return date(y, m, d).isoformat()
        except ValueError:
            return text
    match = re.fullmatch(r"(\d{1,2})[/\-](\d{4})", text)  # 08/2027 on a medicine strip means the end of August 2027
    if match and end_of_month:
        m, y = int(match.group(1)), int(match.group(2))
        if 1 <= m <= 12:
            return date(y, m, calendar.monthrange(y, m)[1]).isoformat()
    words = re.findall(r"[a-z]+|\d+", text.lower())
    month = next((MONTHS[w] for w in words if w in MONTHS), None)
    numbers = [int(w) for w in words if w.isdigit()]
    if month and len(numbers) == 2:
        d, y = (numbers if numbers[1] > 31 else numbers[::-1])
        try:
            return date(y, month, d).isoformat()
        except ValueError:
            pass
    for fmt in ("%Y/%m/%d", "%Y.%m.%d"):
        try:
            return datetime.strptime(text, fmt).date().isoformat()
        except ValueError:
            pass
    return text  # the schema check will reject it


STRENGTH = re.compile(r"(\d+(?:\.\d+)?)\s*(mg|mcg|µg|g|ml|iu|%)(?:\s*/\s*(\d*\s*ml))?", re.I)
FORMS = re.compile(r"(?:(?<![a-z])|(?<=mg)|(?<=ml))(tablets?|tabs?|capsules?|caps?|syrup|suspension|injection|cream|ointment|drops|inhaler|gel)\b", re.I)


def split_medicine(text) -> dict:
    """'Amlodipine5 mg tablets' (as OCR often reads it) -> medicine, strength, form."""
    if not isinstance(text, str):
        return {}
    text = re.sub(r"(?<=\d)[oO](?=\d|\s*(?:mg|ml|mcg|g)\b)", "0", text)  # OCR reads 0 as o: "5o0 mg" -> "500 mg"
    out = {}
    strength = STRENGTH.search(text)
    if strength:
        out["strength"] = f"{strength.group(1)} {strength.group(2).lower()}" + (f"/{strength.group(3).replace(' ', '')}" if strength.group(3) else "")
    form = FORMS.search(text, strength.end() if strength else 0) or FORMS.search(text)
    if form:
        out["form"] = form.group(1).lower()
    name = text[: strength.start()] if strength else (text[: form.start()] if form else text)
    out["medicine"] = name.strip(" -,") or text
    return out


def clean_text(value):
    if isinstance(value, str):
        return re.sub(r"\s+", " ", CONTROL.sub("", value)).strip() or None
    return value


def rename(raw: dict, spec: Spec, allowed: set, dropped: list, where: str = "") -> dict:
    out = {}
    for name, val in raw.items():
        k = key(name)
        target = k if k in allowed else spec.aliases.get(k)
        if target in allowed and target not in out:
            out[target] = val
        else:
            dropped.append(f"{where}{name}")
    return out


def transform(raw: dict, spec: Spec) -> tuple[dict, list, list]:
    warnings, dropped = [], []
    fields = spec.model.model_fields
    data = rename(raw, spec, set(fields), dropped)
    if spec.doc_type == "pharmacy_invoice":
        line_fields = set(fields["line_items"].annotation.__args__[0].model_fields)
        lines = []
        for n, line in enumerate(data.get("line_items") or []):
            if not isinstance(line, dict):
                continue
            item = {k: clean_text(v) for k, v in rename(line, spec, line_fields, dropped, f"line {n + 1}.").items()}
            for money in ("quantity", "unit_price", "amount"):
                item[money] = amount(item.get(money), warnings, f"line {n + 1} {money}")
            item["expiry_date"] = day(item.get("expiry_date"), warnings, f"line {n + 1} expiry", end_of_month=True)
            lines.append(item)
        data["line_items"] = lines
        for money in ("subtotal", "tax", "total_amount"):
            data[money] = amount(data.get(money), warnings, money)
        data["invoice_date"] = day(data.get("invoice_date"), warnings, "invoice_date")
        data["currency"] = currency(data.get("currency"), warnings)
    elif spec.doc_type == "prescription":
        item_fields = set(fields["items"].annotation.__args__[0].model_fields)
        items = []
        for n, line in enumerate(data.get("items") or []):
            if not isinstance(line, dict):
                continue
            item = {k: clean_text(v) for k, v in rename(line, spec, item_fields, dropped, f"item {n + 1}.").items()}
            parts = split_medicine(item.get("medicine"))
            if parts and not item.get("strength") and parts.get("strength"):  # strength written inside the name
                item["medicine"] = parts["medicine"]
            item.update({k: v for k, v in parts.items() if not item.get(k)})
            if isinstance(item.get("directions"), str):  # OCR joins numbers and words: "Take1tablet" -> "Take 1 tablet"
                item["directions"] = re.sub(r"(?<=[A-Za-z])(?=\d)|(?<=\d)(?=[A-Za-z])", " ", item["directions"])
            quantity = item.get("quantity")
            if isinstance(quantity, str):
                found = re.search(r"\d+", quantity)
                item["quantity"] = int(found.group()) if found else quantity
            items.append(item)
        data["items"] = items
        data["issue_date"] = day(data.get("issue_date"), warnings, "issue_date")
    elif spec.doc_type == "contract":
        party_fields = {"name", "role"}
        data["parties"] = [{k: clean_text(v) for k, v in rename(p, spec, party_fields, dropped, "party.").items()}
                           for p in data.get("parties") or [] if isinstance(p, dict)]
        for name in ("effective_date", "expiration_date"):
            data[name] = day(data.get(name), warnings, name)
        value = data.get("contract_value")
        if isinstance(value, str) and data.get("currency") is None:
            code = next((c for s, c in SYMBOLS.items() if s in value.lower()), None)
            data["currency"] = code
        data["contract_value"] = amount(value, warnings, "contract_value")
        data["currency"] = currency(data.get("currency"), warnings)
        notice = data.get("termination_notice_days")
        if isinstance(notice, str):
            found = re.search(r"\d+", notice)
            data["termination_notice_days"] = int(found.group()) * (30 if "month" in notice.lower() else 1) if found else notice
    for name, val in list(data.items()):
        if isinstance(val, str):
            data[name] = clean_text(val)
    return data, warnings, dropped


def problems(error: ValidationError) -> list[dict]:
    """Which field failed and why, without the value itself (it may be personal data)."""
    return [{"field": ".".join(str(p) for p in e["loc"]), "problem": e["msg"]} for e in error.errors()]


def normalize(raw: dict, spec: Spec, confidence: dict | None = None) -> Normalized:
    data, warnings, dropped = transform(raw, spec) if spec.aliases else (raw, [], [])
    try:
        model = spec.model.model_validate(data)
    except ValidationError as error:
        raise OutputRejected("schema_invalid", f"The answer does not match {spec.schema_id}", problems(error)) from None
    filled = sum(1 for f in spec.key_fields if getattr(model, f) not in (None, [], ""))
    return Normalized(model, warnings, dropped, round(filled / len(spec.key_fields), 2), confidence or {})


def from_response(response: AIResponse, spec: Spec) -> Normalized:
    raw = response.data if response.data is not None else parse_json(response.text)
    return normalize(raw, spec, response.confidence)
