"""Local provider: no network and no AI model. It keeps the app working offline (the old demo mode) and is used in tests.

It reads documents that have a text layer, using simple "Label: value" rules, and answers with JSON in its own
field names. The normalisation layer then maps them to the canonical schema, exactly as for any other provider.
It cannot read photos or scans, so for those it says "unsupported" and the gateway moves to a fallback.
"""

from __future__ import annotations

import json
import re

from ai.contracts import AIProvider, AIRequest, AIResponse, Capability, ErrorKind, ProviderError
from ai.providers.base import IMAGES, PDF

SAMPLE_MEDICINE = {
    "is_medical_image": True,
    "image_type": "medicine strip (demo)",
    "medicines": [{
        "name": "Paracetamol", "strength": "500 mg", "used_for": "Fever and mild to moderate pain",
        "dose_per_intake": "1 tablet", "times_per_day": "3 times a day (every 6-8 hours)", "timing": "After food",
        "duration": "3 days", "total_quantity": "9 tablets", "source": "standard_label",
        "warnings": ["Do not take more than 4 g (8 tablets) in 24 hours", "Avoid alcohol",
                     "Consult a doctor if fever lasts more than 3 days"],
    }],
    "notes": "Demo mode: set an AI provider and its key in .env for real analysis.",
}
KEYWORDS = {"prescription": ("prescription", "prescriber", "directions", "script", "patient ref"),
            "pharmacy_invoice": ("invoice", "pharmacy", "chemist", "batch", "gst"),
            "contract": ("agreement", "contract", "party", "governing law", "termination")}


def pdf_text(data: bytes) -> str:
    """Text shown with Tj in an uncompressed PDF, one line per text block."""
    found = re.findall(rb"\(((?:\\.|[^\\)])*)\)\s*Tj", data)
    return "\n".join(re.sub(rb"\\(.)", rb"\1", part).decode("latin-1") for part in found)


def fields(text: str) -> dict:
    out: dict = {}
    for line in text.splitlines():
        if ":" not in line:
            continue
        if line.lower().startswith(("item:", "medicine:")) and "|" in line:  # Item: name | Qty: 2 | Rate: 10 | Amount: 20 ...
            parts = [p.split(":", 1) for p in line.split("|") if ":" in p]
            key = "Items" if line.lower().startswith("item:") else "Medicines"
            out.setdefault(key, []).append({k.strip(): v.strip() for k, v in parts})
        elif line.lower().startswith("party:"):  # Party: Name (Role)
            match = re.match(r"party:\s*(.+?)\s*(?:\((.+)\))?$", line, re.I)
            out.setdefault("Parties", []).append({"Party Name": match.group(1), "Role": match.group(2)})
        else:
            key, val = line.split(":", 1)
            out[key.strip()] = val.strip()
    return out


class LocalProvider(AIProvider):
    name = "local"
    capabilities = frozenset({Capability.OCR, Capability.DOCUMENT_EXTRACTION, Capability.STRUCTURED_OUTPUT, Capability.CLASSIFICATION})
    media_types = IMAGES | {PDF}

    def supports(self, request: AIRequest) -> tuple[bool, str]:
        ok, why = super().supports(request)
        if ok and request.task != "medicine_label" and request.document and request.document.media_type != PDF:
            return False, "reads only text PDFs; photos and scans need an OCR provider"
        return ok, why

    async def execute(self, request: AIRequest) -> AIResponse:
        if request.task == "medicine_label":
            return AIResponse(self.name, "rules", text=json.dumps(SAMPLE_MEDICINE))
        doc = request.document
        text = pdf_text(doc.content) if doc and doc.media_type == PDF else ""
        if request.capability == Capability.CLASSIFICATION:
            haystack = (text + " " + (doc.filename if doc else "")).lower()
            scores = {kind: sum(word in haystack for word in words) for kind, words in KEYWORDS.items()}
            best = max(scores, key=scores.get)
            sure = scores[best] / len(KEYWORDS[best])
            return AIResponse(self.name, "rules", text=json.dumps({"document_type": best if sure else "unknown", "confidence": round(sure, 2)}))
        if not text:
            raise ProviderError(self.name, ErrorKind.UNSUPPORTED, "no_text_layer", "This file has no text layer; a scan needs an OCR provider")
        if request.capability == Capability.OCR:
            return AIResponse(self.name, "rules", text=text)
        return AIResponse(self.name, "rules", text=json.dumps(fields(text)))
