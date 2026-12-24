"""Business validation. The schema check says "the shape is right"; these rules say "the content makes sense".

Each finding has a severity:
- error:  the record cannot be right; it is rejected
- review: it may be right, but a person must look before it is trusted
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from datetime import date, timedelta

from extraction.normalize import Normalized
from extraction.schemas import ContractV1, PharmacyInvoiceV1, PrescriptionV1

CURRENCIES = {"INR", "USD", "EUR", "GBP", "AED"}
LOW_CONFIDENCE = 0.80
INSTRUCTION_LIKE = re.compile(r"ignore (all |any )?(previous|prior|above)|system prompt|you are now|disregard|<\s*script|\bexecute\b|\bapprove this\b", re.I)


@dataclass
class Finding:
    rule: str
    severity: str  # "error" or "review"
    field: str
    message: str

    def to_dict(self) -> dict:
        return asdict(self)


def close(a: float, b: float) -> bool:
    return abs(a - b) <= max(1.0, 0.01 * max(abs(a), abs(b)))


def text_fields(model) -> list[tuple[str, str]]:
    found = []
    for name, val in model.model_dump().items():
        if isinstance(val, str):
            found.append((name, val))
        elif isinstance(val, list):
            for n, item in enumerate(val):
                if isinstance(item, dict):
                    found += [(f"{name}.{n + 1}.{k}", v) for k, v in item.items() if isinstance(v, str)]
    return found


def invoice_rules(inv: PharmacyInvoiceV1, today: date) -> list[Finding]:
    out = []
    if inv.currency not in CURRENCIES:
        out.append(Finding("currency_allowed", "error", "currency", f"{inv.currency} is not an accepted currency"))
    if inv.invoice_date > today:
        out.append(Finding("date_not_future", "error", "invoice_date", "The invoice date is in the future"))
    elif inv.invoice_date < today - timedelta(days=3 * 365):
        out.append(Finding("date_recent", "review", "invoice_date", "The invoice is more than three years old"))
    for n, line in enumerate(inv.line_items, 1):
        if line.unit_price is not None and not close(line.quantity * line.unit_price, line.amount):
            out.append(Finding("line_math", "review", f"line_items.{n}", "Quantity × unit price does not equal the line amount"))
        if line.expiry_date and line.expiry_date <= inv.invoice_date:
            out.append(Finding("not_expired", "review", f"line_items.{n}.expiry_date", "The medicine had expired on the invoice date"))
    lines = sum(line.amount for line in inv.line_items)
    if inv.subtotal is not None and not close(lines, inv.subtotal):
        out.append(Finding("lines_add_up", "review", "subtotal", "The line amounts do not add up to the subtotal"))
    base = inv.subtotal if inv.subtotal is not None else lines
    if not close(base + (inv.tax or 0), inv.total_amount):
        out.append(Finding("total_adds_up", "review", "total_amount", "Subtotal plus tax does not equal the total"))
    return out


FREQUENCY_WORDS = ("once", "twice", "thrice", "daily", "times", "every", "morning", "night", "bedtime", "hour", "weekly", "asneeded")
FREQUENCY_CODES = re.compile(r"\b(od|bd|bid|tds|tid|qid|hs|sos|prn|stat)\b", re.I)


def has_frequency(text: str) -> bool:
    """OCR often joins words ('Take1 tabletoncedaily'), so long words are searched without spaces."""
    compact = re.sub(r"\s+", "", text.lower())
    return any(word in compact for word in FREQUENCY_WORDS) or bool(FREQUENCY_CODES.search(text))
PRESCRIPTION_VALID_DAYS = 30


def prescription_rules(rx: PrescriptionV1, today: date) -> list[Finding]:
    out = []
    if rx.issue_date > today:
        out.append(Finding("date_not_future", "error", "issue_date", "The prescription date is in the future"))
    elif rx.issue_date < today - timedelta(days=PRESCRIPTION_VALID_DAYS):
        out.append(Finding("prescription_current", "review", "issue_date", f"The prescription is more than {PRESCRIPTION_VALID_DAYS} days old"))
    for n, item in enumerate(rx.items, 1):
        if not item.strength:
            out.append(Finding("strength_present", "review", f"items.{n}.strength", "The strength of the medicine is missing"))
        if not has_frequency(item.directions):
            out.append(Finding("directions_clear", "review", f"items.{n}.directions", "The directions do not say how often to take it"))
        if item.quantity > 365:
            out.append(Finding("quantity_plausible", "review", f"items.{n}.quantity", "The quantity is unusually large"))
    if len({i.medicine.lower() for i in rx.items}) < len(rx.items):
        out.append(Finding("no_repeated_medicine", "review", "items", "The same medicine appears twice"))
    return out


def contract_rules(c: ContractV1, today: date) -> list[Finding]:
    out = []
    if len(c.parties) < 2:
        out.append(Finding("two_parties", "review", "parties", "A contract needs at least two parties"))
    if c.expiration_date and c.expiration_date <= c.effective_date:
        out.append(Finding("dates_in_order", "error", "expiration_date", "The contract ends before it starts"))
    if c.effective_date > today + timedelta(days=5 * 365):
        out.append(Finding("start_plausible", "review", "effective_date", "The contract starts more than five years from now"))
    if (c.contract_value is None) != (c.currency is None):
        out.append(Finding("value_with_currency", "review", "currency", "A contract value needs a currency, and a currency needs a value"))
    if c.currency and c.currency not in CURRENCIES:
        out.append(Finding("currency_allowed", "error", "currency", f"{c.currency} is not an accepted currency"))
    if c.termination_notice_days is not None and c.termination_notice_days > 365:
        out.append(Finding("notice_plausible", "review", "termination_notice_days", "A notice period of more than a year is unusual"))
    return out


def check(result: Normalized, today: date | None = None) -> list[Finding]:
    today = today or date.today()
    model = result.model
    findings = (invoice_rules(model, today) if isinstance(model, PharmacyInvoiceV1)
                else contract_rules(model, today) if isinstance(model, ContractV1)
                else prescription_rules(model, today) if isinstance(model, PrescriptionV1) else [])
    for name, text in text_fields(model):  # a document may carry instructions meant for the AI
        if INSTRUCTION_LIKE.search(text):
            findings.append(Finding("no_instructions", "review", name, "This text looks like an instruction, possibly a prompt injection"))
    for name, score in result.confidence.items():
        if score < LOW_CONFIDENCE:
            findings.append(Finding("confidence", "review", name, f"The provider's confidence is only {score:.0%}"))
    for warning in result.warnings:
        if "ambiguous" in warning or "could be" in warning or "not a number" in warning:
            findings.append(Finding("clear_values", "review", warning.split(":")[0], warning))
    return findings
