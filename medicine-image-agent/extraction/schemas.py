"""Canonical output schemas. Downstream code only ever sees these shapes, whichever provider produced the data.

Each schema has a version. A new version is added beside the old one, so stored records keep their meaning.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Text = dict  # JSON schema fragment


class Canonical(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


# ---------- pharmacy invoice ----------
class InvoiceLine(Canonical):
    description: str = Field(min_length=1, max_length=200)
    quantity: float = Field(gt=0)
    unit_price: float | None = Field(default=None, ge=0)
    amount: float = Field(ge=0)
    batch_number: str | None = Field(default=None, max_length=40)
    expiry_date: date | None = None


class PharmacyInvoiceV1(Canonical):
    pharmacy_name: str = Field(min_length=2, max_length=120)
    invoice_number: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9/\-_.]{0,39}$")
    invoice_date: date
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    line_items: list[InvoiceLine] = Field(min_length=1, max_length=200)
    subtotal: float | None = Field(default=None, ge=0)
    tax: float | None = Field(default=None, ge=0)
    total_amount: float = Field(gt=0)
    drug_license_number: str | None = Field(default=None, max_length=40)


# ---------- contract ----------
class Party(Canonical):
    name: str = Field(min_length=2, max_length=160)
    role: str | None = Field(default=None, max_length=60)


class ContractV1(Canonical):
    title: str = Field(min_length=3, max_length=200)
    contract_number: str | None = Field(default=None, max_length=60)
    parties: list[Party] = Field(min_length=1, max_length=20)
    effective_date: date
    expiration_date: date | None = None
    governing_law: str | None = Field(default=None, max_length=100)
    contract_value: float | None = Field(default=None, gt=0)
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    payment_terms: str | None = Field(default=None, max_length=500)
    termination_notice_days: int | None = Field(default=None, ge=0)


# ---------- prescription ----------
class PrescriptionItem(Canonical):
    medicine: str = Field(min_length=2, max_length=120)
    strength: str | None = Field(default=None, max_length=40)
    form: str | None = Field(default=None, max_length=40)
    quantity: int = Field(gt=0)
    directions: str = Field(min_length=3, max_length=300)


class PrescriptionV1(Canonical):
    script_id: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9/\-]{2,39}$")
    issue_date: date
    patient_ref: str | None = Field(default=None, max_length=40)  # a reference number only; names are never extracted
    prescriber_id: str = Field(pattern=r"^[A-Za-z0-9/\-]{3,30}$")
    items: list[PrescriptionItem] = Field(min_length=1, max_length=20)


# ---------- medicine label (the existing feature, unchanged shape) ----------
class Medicine(Canonical):
    name: str
    strength: str
    used_for: str
    dose_per_intake: str
    times_per_day: str
    timing: str
    duration: str
    total_quantity: str
    source: Literal["prescription", "standard_label"]
    warnings: list[str]


class MedicineLabelV1(Canonical):
    is_medical_image: bool
    image_type: str
    medicines: list[Medicine]
    notes: str


# ---------- the JSON schema sent to providers ----------
def nullable(kind: str) -> Text:
    return {"type": [kind, "null"]}


def obj(properties: dict, required: list | None = None) -> Text:
    """Strict shape accepted by every provider: all keys listed, nothing extra; optional values may be null."""
    return {"type": "object", "properties": properties, "required": required or list(properties), "additionalProperties": False}


S, N = {"type": "string"}, {"type": "number"}
INVOICE_SCHEMA = obj({
    "pharmacy_name": S, "invoice_number": S, "invoice_date": {"type": "string", "description": "YYYY-MM-DD"},
    "currency": {"type": "string", "description": "ISO 4217 code, e.g. INR"},
    "line_items": {"type": "array", "items": obj({"description": S, "quantity": N, "unit_price": nullable("number"), "amount": N,
                                                   "batch_number": nullable("string"), "expiry_date": nullable("string")})},
    "subtotal": nullable("number"), "tax": nullable("number"), "total_amount": N, "drug_license_number": nullable("string")})
CONTRACT_SCHEMA = obj({
    "title": S, "contract_number": nullable("string"), "parties": {"type": "array", "items": obj({"name": S, "role": nullable("string")})},
    "effective_date": {"type": "string", "description": "YYYY-MM-DD"}, "expiration_date": nullable("string"),
    "governing_law": nullable("string"), "contract_value": nullable("number"), "currency": nullable("string"),
    "payment_terms": nullable("string"), "termination_notice_days": nullable("integer")})
PRESCRIPTION_SCHEMA = obj({
    "script_id": S, "issue_date": {"type": "string", "description": "YYYY-MM-DD"}, "patient_ref": nullable("string"), "prescriber_id": S,
    "items": {"type": "array", "items": obj({"medicine": S, "strength": nullable("string"), "form": nullable("string"),
                                              "quantity": {"type": "integer"}, "directions": S})}})
MEDICINE_SCHEMA = obj({
    "is_medical_image": {"type": "boolean"}, "image_type": S,
    "medicines": {"type": "array", "items": obj({
        "name": S, "strength": S, "used_for": S, "dose_per_intake": S, "times_per_day": S, "timing": S, "duration": S,
        "total_quantity": S, "source": {"type": "string", "enum": ["prescription", "standard_label"]},
        "warnings": {"type": "array", "items": S}})},
    "notes": S})
CLASSIFY_SCHEMA = obj({"document_type": {"type": "string", "enum": ["prescription", "pharmacy_invoice", "contract", "unknown"]}, "confidence": N})


@dataclass(frozen=True)
class Spec:
    doc_type: str
    version: str
    model: type[Canonical]
    provider_schema: Text
    instructions: str
    aliases: dict              # other names providers use for our fields
    key_fields: tuple          # used for the completeness score

    @property
    def schema_id(self) -> str:
        return f"{self.doc_type}/{self.version}"


SPECS = {
    ("pharmacy_invoice", "1.0"): Spec(
        "pharmacy_invoice", "1.0", PharmacyInvoiceV1, INVOICE_SCHEMA,
        "You extract data from pharmacy invoices. Report the pharmacy, invoice number and date, every medicine line, "
        "the totals and the currency. Do not report patient names or any other personal details of the patient.",
        {"pharmacy": "pharmacy_name", "vendor": "pharmacy_name", "vendor_name": "pharmacy_name", "store": "pharmacy_name",
         "invoice_no": "invoice_number", "invoice_id": "invoice_number", "bill_no": "invoice_number", "number": "invoice_number",
         "date": "invoice_date", "bill_date": "invoice_date", "items": "line_items", "lines": "line_items", "medicines": "line_items",
         "total": "total_amount", "grand_total": "total_amount", "amount_due": "total_amount", "net_amount": "total_amount",
         "sub_total": "subtotal", "gst": "tax", "total_tax": "tax", "dl_no": "drug_license_number", "drug_license": "drug_license_number",
         "item": "description", "name": "description", "product": "description", "qty": "quantity", "rate": "unit_price",
         "price": "unit_price", "mrp": "unit_price", "line_total": "amount", "batch": "batch_number", "batch_no": "batch_number",
         "expiry": "expiry_date", "exp": "expiry_date"},
        ("pharmacy_name", "invoice_number", "invoice_date", "currency", "line_items", "total_amount", "subtotal", "tax")),
    ("contract", "1.0"): Spec(
        "contract", "1.0", ContractV1, CONTRACT_SCHEMA,
        "You extract data from contracts and agreements. Report the title, contract number, the parties and their roles, "
        "the effective and expiry dates, governing law, contract value and currency, payment terms and the termination notice in days.",
        {"agreement": "title", "contract_title": "title", "contract_no": "contract_number", "contract_id": "contract_number",
         "party_name": "name", "start_date": "effective_date", "commencement_date": "effective_date", "expiry_date": "expiration_date",
         "end_date": "expiration_date", "jurisdiction": "governing_law", "law": "governing_law", "value": "contract_value",
         "notice_period": "termination_notice_days", "termination_notice": "termination_notice_days", "payment": "payment_terms"},
        ("title", "parties", "effective_date", "expiration_date", "governing_law", "contract_value", "payment_terms")),
    ("prescription", "1.0"): Spec(
        "prescription", "1.0", PrescriptionV1, PRESCRIPTION_SCHEMA,
        "You extract data from medical prescriptions for a pharmacy. Report the script ID, issue date, the patient reference number, "
        "the prescriber ID, and for every medicine its name, strength, form, quantity and directions. "
        "Never report the patient's name, address or phone number.",
        {"script": "script_id", "rx_id": "script_id", "prescription_id": "script_id", "script_no": "script_id", "date": "issue_date",
         "prescribed_on": "issue_date", "date_of_issue": "issue_date", "patient_id": "patient_ref", "patient_reference": "patient_ref",
         "patient_ref_no": "patient_ref", "doctor_id": "prescriber_id", "prescriber": "prescriber_id", "registration_no": "prescriber_id",
         "medicines": "items", "drugs": "items", "lines": "items", "medicine_and_strength": "medicine", "drug": "medicine",
         "name": "medicine", "qty": "quantity", "sig": "directions", "dosage": "directions", "instructions": "directions"},
        ("script_id", "issue_date", "patient_ref", "prescriber_id", "items")),
    ("medicine_label", "1.0"): Spec(
        "medicine_label", "1.0", MedicineLabelV1, MEDICINE_SCHEMA, "", {}, ("is_medical_image", "medicines")),
}
LATEST = {"prescription": "1.0", "pharmacy_invoice": "1.0", "contract": "1.0", "medicine_label": "1.0"}
DOCUMENT_TYPES = ("prescription", "pharmacy_invoice", "contract")


def get(doc_type: str, version: str | None = None) -> Spec:
    key = (doc_type, version or LATEST.get(doc_type, ""))
    if key not in SPECS:
        raise KeyError(f"No schema for {doc_type} {version or ''}".strip())
    return SPECS[key]
