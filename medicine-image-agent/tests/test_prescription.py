"""Prescriptions: schema, rules, OCR label pairing, and every sample document giving its expected result."""

import importlib.util
import json
from datetime import date
from pathlib import Path

import pytest

from ai.config import build_gateway
from ai.contracts import AIRequest, Capability, Document
from ai.providers.local import LocalProvider
from ai.providers.local_ocr import pair_fields
from extraction import normalize, schemas, validation
from extraction.gate import Store
from extraction.service import ExtractionService

SAMPLES = Path(__file__).parent.parent / "samples"
SPEC = schemas.get("prescription")
TODAY = date(2026, 12, 23)
HAS_OCR = importlib.util.find_spec("rapidocr_onnxruntime") is not None


def rx(**changes):
    base = {"Script ID": "ES-1001", "Date": "17/12/2026", "Patient Ref": "JT-1", "Prescriber ID": "3022145",
            "Medicines": [{"Medicine": "Amlodipine5 mg tablets", "Qty": "30 tablets", "Directions": "Take1 tablet once daily"}]}
    return base | changes


def rules(data):
    return {f.rule: f.severity for f in validation.check(normalize.normalize(data, SPEC), TODAY)}


def test_prescription_becomes_canonical():
    model = normalize.normalize(rx(**{"Patient Name": "R. Sharma"}), SPEC)
    item = model.model.items[0]
    assert (item.medicine, item.strength, item.form, item.quantity) == ("Amlodipine", "5 mg", "tablets", 30)
    assert item.directions == "Take 1 tablet once daily" and model.model.issue_date == date(2026, 12, 17)
    assert "Patient Name" in model.dropped  # a patient name is never kept


@pytest.mark.parametrize("text,expected", [
    ("Atorvastatin10mgtablets", ("Atorvastatin", "10 mg", "tablets")), ("Insulin 100 IU/ml injection", ("Insulin", "100 iu/ml", "injection")),
    ("Paracetamol", ("Paracetamol", None, None))])
def test_medicine_name_strength_and_form(text, expected):
    parts = normalize.split_medicine(text)
    assert (parts.get("medicine"), parts.get("strength"), parts.get("form")) == expected


def test_prescription_rules():
    assert rules(rx()) == {}
    assert rules(rx(Date="2027-01-15"))["date_not_future"] == "error"
    assert rules(rx(Date="2026-10-01"))["prescription_current"] == "review"
    assert rules(rx(Medicines=[{"Medicine": "Ibuprofen 400 mg", "Qty": "15", "Directions": "As advised"}]))["directions_clear"] == "review"
    assert rules(rx(Medicines=[{"Medicine": "Ibuprofen", "Qty": "15", "Directions": "Take 1 BD"}]))["strength_present"] == "review"
    with pytest.raises(Exception):
        normalize.normalize({k: v for k, v in rx().items() if k != "Prescriber ID"}, SPEC)


def line(text, x, y, score=0.99):
    return {"text": text, "x": x, "y": y, "h": 22, "score": score}


def test_ocr_labels_below_inline_and_joined():
    lines = [line("ScriptIDES-574354", 670, 20), line("PATIENTREF", 40, 100), line("JT-0501", 40, 122),
             line("DATE.", 40, 172), line("2026-12-17", 40, 195), line("Prescriber ID: 3022145", 40, 240, 0.7),
             line("MEDICINEANDSTRENGTH", 40, 300), line("Amlodipine 5 mg tablets", 40, 322), line("TEST DATA", 420, 330),
             line("Quantity:30", 40, 380), line("Directions: Take 1 tablet once daily", 40, 420)]
    data, confidence = pair_fields(lines, "prescription")
    assert data == {"script_id": "ES-574354", "patient_ref": "JT-0501", "issue_date": "2026-12-17", "prescriber_id": "3022145",
                    "items": [{"medicine": "Amlodipine 5 mg tablets", "quantity": "30", "directions": "Take 1 tablet once daily"}]}
    assert confidence["prescriber_id"] == 0.7  # low OCR confidence is kept, so the rules send it to review
    assert "low confidence" not in json.dumps(data)


def test_text_provider_leaves_photos_to_ocr():
    photo = AIRequest("cid-12345678", Capability.DOCUMENT_EXTRACTION, "prescription", document=Document(b"\x89PNG", "image/png"))
    assert LocalProvider().supports(photo)[0] is False


@pytest.mark.anyio
@pytest.mark.skipif(not HAS_OCR, reason="offline OCR not installed (pip install -r requirements-ocr.txt)")
async def test_every_sample_gives_its_expected_result():
    expected = json.loads((SAMPLES / "expected.json").read_text())
    svc = ExtractionService(build_gateway({}), Store(":memory:"), today=TODAY)
    for name, outcome in expected.items():  # in file order: the duplicate comes after the original
        kind = {"pdf": "application/pdf", "png": "image/png", "jpg": "image/jpeg"}[name.rsplit(".", 1)[1]]
        result = await svc.extract((SAMPLES / name).read_bytes(), kind, name)
        assert result["status"] in outcome.replace("(", " ").split(), (name, result["status"], result.get("findings"))


@pytest.fixture
def anyio_backend():
    return "asyncio"


def test_ocr_zero_read_as_letter_o():
    assert normalize.split_medicine("Paracetamol5o0 mg tablets")["strength"] == "500 mg"
    assert normalize.split_medicine("Combiflam")["medicine"] == "Combiflam"
