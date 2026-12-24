"""Offline OCR adapter (RapidOCR with ONNX models, runs on this computer, no key and no network).

Optional: pip install -r requirements-ocr.txt. It reads photos and scans line by line, then pairs each label
("DATE", "Script ID", "Quantity: 30") with its value, whether the value is on the same line or on the line below.
Each field keeps the OCR confidence, so blurred or unclear text is sent to review by the business rules.
"""

from __future__ import annotations

import asyncio
import json
import re

from ai.contracts import AIProvider, AIRequest, AIResponse, Capability, ErrorKind, ProviderError
from ai.providers.local import KEYWORDS

LABELS = {
    "prescription": {"script id": "script_id", "rx id": "script_id", "prescription id": "script_id", "patient ref": "patient_ref",
                     "patient id": "patient_ref", "prescriber id": "prescriber_id", "doctor id": "prescriber_id", "reg no": "prescriber_id",
                     "date of issue": "issue_date", "date": "issue_date", "medicine and strength": "item.medicine", "medicine": "item.medicine",
                     "drug": "item.medicine", "quantity": "item.quantity", "qty": "item.quantity", "directions": "item.directions",
                     "dosage": "item.directions", "sig": "item.directions"},
    "pharmacy_invoice": {"pharmacy": "pharmacy_name", "invoice no": "invoice_number", "date": "invoice_date", "currency": "currency",
                         "subtotal": "subtotal", "gst": "tax", "tax": "tax", "grand total": "total_amount", "total": "total_amount",
                         "dl no": "drug_license_number"},
    "contract": {"title": "title", "contract no": "contract_number", "effective date": "effective_date", "expiry date": "expiration_date",
                 "governing law": "governing_law", "value": "contract_value", "payment terms": "payment_terms",
                 "notice period": "termination_notice_days", "party": "party"},
}


def label_patterns(task: str) -> list[tuple[re.Pattern, str]]:
    """Longest labels first; OCR often drops the spaces in labels ('PATIENTREF'), so spaces are optional."""
    out = []
    for label, target in sorted(LABELS.get(task, {}).items(), key=lambda kv: -len(kv[0])):
        words = r"\s*".join(re.escape(w) for w in label.split())
        # "Date: x", "Date:x", "DATE." then x below, or "ScriptIDES-5" where OCR lost the space before a capital or digit
        out.append((re.compile(rf"^\s*{words}\s*(?:[:#.\-]\s*|\s+|$|(?-i:(?=[A-Z0-9])))(?P<value>.*)$", re.I), target))
    return out


def read_label(text: str, patterns) -> tuple[str, str] | None:
    for pattern, target in patterns:
        found = pattern.match(text)
        if found:
            return target, found.group("value").strip()
    return None


def pair_fields(lines: list[dict], task: str) -> tuple[dict, dict]:
    """Labels and values from OCR lines (each with text, x, y, h, score), in reading order."""
    patterns = label_patterns(task)
    lines = sorted(lines, key=lambda line: (round(line["y"] / 8), line["x"]))
    data: dict = {}
    confidence: dict = {}
    used: set = set()
    for i, line in enumerate(lines):
        if i in used:
            continue
        found = read_label(line["text"], patterns)
        if not found:
            continue
        target, value = found
        score = line["score"]
        if not value:  # the value is the next line below, in the same column
            below = next((k for k in range(i + 1, len(lines)) if k not in used and abs(lines[k]["x"] - line["x"]) < 80
                          and 0 < lines[k]["y"] - line["y"] < 3 * line["h"] + 24 and not read_label(lines[k]["text"], patterns)), None)
            if below is None:
                continue
            used.add(below)
            value, score = lines[below]["text"], min(score, lines[below]["score"])
        if target.startswith("item."):
            field = target.split(".", 1)[1]
            items = data.setdefault("items", [])
            if field == "medicine" or not items or field in items[-1]:
                items.append({})
            items[-1][field] = value
            confidence["items"] = min(confidence.get("items", 1.0), score)
        elif target == "party":
            name, _, role = value.partition("(")
            data.setdefault("parties", []).append({"name": name.strip(), "role": role.rstrip(")").strip() or None})
        elif target not in data:
            data[target] = value
            confidence[target] = round(score, 3)
    return data, confidence


class LocalOCRProvider(AIProvider):
    name = "local_ocr"
    capabilities = frozenset({Capability.OCR, Capability.DOCUMENT_EXTRACTION, Capability.CLASSIFICATION})
    media_types = frozenset({"image/png", "image/jpeg", "image/webp", "image/tiff", "image/bmp"})
    tasks = frozenset({"prescription", "pharmacy_invoice", "contract", "classify"})

    def __init__(self):
        self._engine = None

    def engine(self):
        if self._engine is None:
            from rapidocr_onnxruntime import RapidOCR  # loaded on first use, so the app starts fast
            self._engine = RapidOCR()
        return self._engine

    def read(self, content: bytes) -> list[dict]:
        try:
            found, _ = self.engine()(content)
        except Exception as error:  # a broken or unsupported image
            raise ProviderError(self.name, ErrorKind.BAD_REQUEST, "unreadable_image", type(error).__name__) from None
        return [{"text": text, "x": box[0][0], "y": box[0][1], "h": abs(box[3][1] - box[0][1]) or 12, "score": float(score)}
                for box, text, score in (found or [])]

    async def execute(self, request: AIRequest) -> AIResponse:
        if request.document is None:
            raise ProviderError(self.name, ErrorKind.BAD_REQUEST, "no_document", "A document is required")
        lines = await asyncio.to_thread(self.read, request.document.content)  # OCR is CPU work; keep the server responsive
        if not lines:
            raise ProviderError(self.name, ErrorKind.INVALID_OUTPUT, "no_text", "No text was found in the image")
        text = "\n".join(line["text"] for line in sorted(lines, key=lambda line: (line["y"], line["x"])))
        if request.capability == Capability.OCR:
            return AIResponse(self.name, "rapidocr", text=text)
        if request.capability == Capability.CLASSIFICATION:
            low = text.lower()
            scores = {kind: sum(word.replace(" ", "") in low.replace(" ", "") for word in words) for kind, words in KEYWORDS.items()}
            best = max(scores, key=scores.get)
            sure = min(1.0, scores[best] / 2) if scores[best] > max(v for k, v in scores.items() if k != best) else 0.0  # two clear words are enough
            return AIResponse(self.name, "rapidocr", text=json.dumps({"document_type": best if sure else "unknown", "confidence": round(sure, 2)}))
        data, confidence = pair_fields(lines, request.task)
        return AIResponse(self.name, "rapidocr", text=json.dumps(data), confidence=confidence)
