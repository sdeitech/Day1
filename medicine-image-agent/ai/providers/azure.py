"""Azure AI Document Intelligence adapter (prebuilt invoice, contract and read models).

Unlike the language-model providers, Azure returns typed fields with a confidence for each one.
The adapter maps them to the field names of our canonical schemas, so the rest of the app sees the same shape.
"""

from __future__ import annotations

import asyncio
from typing import Awaitable, Callable

import httpx

from ai.contracts import AIRequest, AIResponse, Capability, ErrorKind, ProviderError
from ai.providers.base import HttpProvider, b64, retry_after

MODELS = {"pharmacy_invoice": "prebuilt-invoice", "contract": "prebuilt-contract"}
API_VERSION = "2024-11-30"


def value(field: dict | None):
    """The typed value of one Azure field."""
    if not field:
        return None
    for key in ("valueString", "valueDate", "valueNumber", "valueInteger", "valuePhoneNumber"):
        if key in field:
            return field[key]
    if "valueCurrency" in field:
        return field["valueCurrency"].get("amount")
    return field.get("content")


def invoice(fields: dict) -> tuple[dict, dict]:
    total = fields.get("InvoiceTotal") or fields.get("AmountDue") or {}
    items = []
    for item in (fields.get("Items") or {}).get("valueArray", []):
        f = item.get("valueObject", {})
        items.append({"description": value(f.get("Description")), "quantity": value(f.get("Quantity")),
                      "unit_price": value(f.get("UnitPrice")), "amount": value(f.get("Amount")),
                      "batch_number": None, "expiry_date": None})
    data = {"pharmacy_name": value(fields.get("VendorName")), "invoice_number": value(fields.get("InvoiceId")),
            "invoice_date": value(fields.get("InvoiceDate")), "currency": (total.get("valueCurrency") or {}).get("currencyCode"),
            "line_items": items, "subtotal": value(fields.get("SubTotal")), "tax": value(fields.get("TotalTax")),
            "total_amount": value(total), "drug_license_number": None}
    names = {"pharmacy_name": "VendorName", "invoice_number": "InvoiceId", "invoice_date": "InvoiceDate", "total_amount": "InvoiceTotal"}
    confidence = {ours: fields[theirs]["confidence"] for ours, theirs in names.items() if theirs in fields and "confidence" in fields[theirs]}
    return data, confidence


def contract(fields: dict) -> tuple[dict, dict]:
    parties = [{"name": value(p.get("valueObject", {}).get("Name")), "role": None} for p in (fields.get("Parties") or {}).get("valueArray", [])]
    places = [value(j.get("valueObject", {}).get("Region")) for j in (fields.get("Jurisdictions") or {}).get("valueArray", [])]
    data = {"title": value(fields.get("Title")), "contract_number": value(fields.get("ContractId")), "parties": parties,
            "effective_date": value(fields.get("EffectiveDate")) or value(fields.get("ExecutionDate")),
            "expiration_date": value(fields.get("ExpirationDate")), "governing_law": next((p for p in places if p), None),
            "contract_value": None, "currency": None, "payment_terms": None, "termination_notice_days": None}
    names = {"title": "Title", "effective_date": "EffectiveDate", "expiration_date": "ExpirationDate"}
    confidence = {ours: fields[theirs]["confidence"] for ours, theirs in names.items() if theirs in fields and "confidence" in fields[theirs]}
    return data, confidence


class AzureDocumentProvider(HttpProvider):
    name = "azure"
    capabilities = frozenset({Capability.OCR, Capability.DOCUMENT_EXTRACTION})
    media_types = frozenset({"application/pdf", "image/jpeg", "image/png", "image/tiff", "image/bmp"})

    def __init__(self, client: httpx.AsyncClient, endpoint: str, api_key: str, max_polls: int = 60,
                 sleep: Callable[[float], Awaitable[None]] = asyncio.sleep):
        super().__init__(client)
        self.endpoint, self.api_key, self.max_polls, self.sleep = endpoint.rstrip("/"), api_key, max_polls, sleep

    def supports(self, request: AIRequest) -> tuple[bool, str]:
        ok, why = super().supports(request)
        if ok and request.capability == Capability.DOCUMENT_EXTRACTION and request.task not in MODELS:
            return False, f"has no model for {request.task}"
        return ok, why

    async def execute(self, request: AIRequest) -> AIResponse:
        if request.document is None:
            raise ProviderError(self.name, ErrorKind.BAD_REQUEST, "no_document", "A document is required")
        model = "prebuilt-read" if request.capability == Capability.OCR else MODELS[request.task]
        headers = {"Ocp-Apim-Subscription-Key": self.api_key}
        started = await self.send("POST", f"{self.endpoint}/documentintelligence/documentModels/{model}:analyze?api-version={API_VERSION}",
                                  json={"base64Source": b64(request.document.content)}, headers=headers)
        where = started.headers.get("operation-location")
        if not where:
            raise ProviderError(self.name, ErrorKind.INVALID_OUTPUT, "no_operation", "No operation location was returned")
        for _ in range(self.max_polls):  # Azure works in the background; ask until it is done
            polled = self.json_of(await self.send("GET", where, headers=headers))
            status = polled.get("status")
            if status == "succeeded":
                return self.result(polled.get("analyzeResult", {}), request, model)
            if status == "failed":
                error = polled.get("error", {})
                kind = ErrorKind.BAD_REQUEST if error.get("code") in ("InvalidRequest", "InvalidContent", "InvalidArgument") else ErrorKind.TRANSIENT
                raise ProviderError(self.name, kind, error.get("code", "failed"), error.get("message", "Analysis failed"))
            await self.sleep(retry_after(started) or 1.0)
        raise ProviderError(self.name, ErrorKind.TIMEOUT, "poll_limit", f"Not finished after {self.max_polls} checks")

    def result(self, analysis: dict, request: AIRequest, model: str) -> AIResponse:
        if request.capability == Capability.OCR:
            return AIResponse(self.name, model, text=analysis.get("content", ""))
        documents = analysis.get("documents") or []
        if not documents:
            raise ProviderError(self.name, ErrorKind.INVALID_OUTPUT, "no_document_found", "No fields were found in the document")
        fields = documents[0].get("fields", {})
        data, confidence = (invoice if request.task == "pharmacy_invoice" else contract)(fields)
        return AIResponse(self.name, model, data=data, confidence=confidence, text=None, finish_reason="succeeded")
