"""The whole workflow: transaction gate, rollback, duplicates, review, audit trail, security, and the HTTP API."""

import json
import logging
from datetime import date

import pytest
from conftest import FakeProvider, fail, no_sleep, ok
from make_samples import INVOICE, SAMPLES, make_pdf

from ai.config import build_gateway
from ai.contracts import ErrorKind
from ai.gateway import AIGateway, RetryPolicy, Routing
from ai.providers.local import LocalProvider
from extraction import files
from extraction.gate import Store
from extraction.observability import redact
from extraction.service import ExtractionService

pytestmark = pytest.mark.anyio
TODAY = date(2026, 12, 23)
PDF = "application/pdf"


def pdf(name):
    return make_pdf(SAMPLES[name])


def service(gateway=None):
    return ExtractionService(gateway or build_gateway({}), Store(":memory:"), today=TODAY)


async def run(svc, data, doc_type=None, name="doc.pdf"):
    return await svc.extract(data, PDF, name, doc_type)


async def test_clean_invoice_is_stored_with_its_lines():
    svc = service()
    result = await run(svc, pdf("pharmacy_invoice_good.pdf"))
    assert result["status"] == "accepted" and result["document_type"] == "pharmacy_invoice" and result["schema"] == "pharmacy_invoice/1.0"
    assert svc.store.count("pharmacy_invoices") == 1 and svc.store.count("invoice_lines") == 2
    assert result["data"]["total_amount"] == 163.28


async def test_doubtful_and_invalid_records_never_reach_trusted_tables():
    svc = service()
    review = await run(svc, pdf("pharmacy_invoice_wrong_total.pdf"))
    rejected = await run(svc, pdf("pharmacy_invoice_missing_number.pdf"))
    bad_contract = await run(svc, pdf("contract_bad_dates.pdf"))
    assert review["status"] == "review" and rejected["status"] == "rejected" and bad_contract["status"] == "rejected"
    assert svc.store.count("pharmacy_invoices") == 0 and svc.store.count("contracts") == 0
    assert svc.store.count("review_queue") == 1 and svc.store.count("rejections") == 2
    assert "data" not in rejected  # rejected data is not passed on


async def test_contract_is_extracted():
    svc = service()
    result = await run(svc, pdf("contract_good.pdf"))
    assert result["status"] == "accepted" and result["data"]["contract_value"] == 480000
    assert svc.store.count("contract_parties") == 2


async def test_transaction_rolls_back_completely(monkeypatch):
    svc = service()
    calls = {"n": 0}
    original = svc.store._line

    def fail_on_second_line(db, invoice_id, n, line):
        calls["n"] += 1
        if calls["n"] == 2:
            raise __import__("sqlite3").OperationalError("disk full")
        original(db, invoice_id, n, line)

    monkeypatch.setattr(svc.store, "_line", fail_on_second_line)
    with pytest.raises(Exception):
        await run(svc, pdf("pharmacy_invoice_good.pdf"))
    assert svc.store.count("pharmacy_invoices") == 0 and svc.store.count("invoice_lines") == 0  # not even the header or first line
    monkeypatch.setattr(svc.store, "_line", original)
    again = await run(svc, pdf("pharmacy_invoice_good.pdf"))  # the failed document can be processed again
    assert again["status"] == "accepted" and svc.store.count("invoice_lines") == 2


async def test_same_file_twice_is_processed_once():
    local = LocalProvider()
    counter = FakeProvider("counted", [])

    async def counted(request):
        counter.calls += 1
        return await LocalProvider.execute(local, request)
    local.execute = counted
    svc = service(AIGateway({"local": local}, Routing("local"), sleep=no_sleep))
    first = await run(svc, pdf("pharmacy_invoice_good.pdf"))
    calls = counter.calls
    second = await run(svc, pdf("pharmacy_invoice_good.pdf"))
    assert second["status"] == "duplicate" and second["first_correlation_id"] == first["correlation_id"]
    assert counter.calls == calls and svc.store.count("pharmacy_invoices") == 1


async def test_same_invoice_number_in_a_new_file_goes_to_review():
    svc = service()
    await run(svc, pdf("pharmacy_invoice_good.pdf"))
    copy = make_pdf(INVOICE + ["Note: scanned again"])  # different bytes, same invoice
    result = await run(svc, copy)
    assert result["status"] == "review" and any(f["rule"] == "not_duplicate" for f in result["findings"])
    assert svc.store.count("pharmacy_invoices") == 1


GOOD_JSON = json.dumps({"pharmacy_name": "City Pharmacy", "invoice_number": "CP-1", "invoice_date": "2026-12-20", "currency": "INR",
                        "line_items": [{"description": "Cetirizine", "quantity": 2, "unit_price": 50, "amount": 100, "batch_number": None, "expiry_date": None}],
                        "subtotal": 100, "tax": 18, "total_amount": 118, "drug_license_number": None})


def fake_gateway(*fakes, attempts=2):
    return AIGateway({f.name: f for f in fakes}, Routing(fakes[0].name, [f.name for f in fakes[1:]]), RetryPolicy(max_attempts=attempts), sleep=no_sleep)


async def test_clean_fallback_answer_is_accepted_and_traced():
    primary, backup = FakeProvider("a", [fail("a", ErrorKind.TRANSIENT)]), FakeProvider("b", [ok("b", GOOD_JSON)])
    svc = service(fake_gateway(primary, backup))
    result = await run(svc, b"%PDF-1.4 scan", "pharmacy_invoice")
    assert result["status"] == "accepted" and result["provider"] == "b" and result["fallback_used"] and result["attempts"] == 3
    record = svc.store.execution(result["correlation_id"])
    for field in ("correlation_id", "operation", "status", "duration_ms", "provider", "attempts", "attempt_count", "fallback_used",
                  "provider_error", "schema_status", "validation", "decision"):
        assert field in record, field
    assert record["fallback_used"] is True and record["schema_status"] == "valid" and record["decision"] == "accepted"


async def test_unclear_fallback_answer_goes_to_review():
    unclear = json.loads(GOOD_JSON) | {"invoice_date": "05/12/2026"}  # day or month first?
    primary, backup = FakeProvider("a", [fail("a", ErrorKind.AUTH)]), FakeProvider("b", [ok("b", json.dumps(unclear))])
    result = await run(service(fake_gateway(primary, backup)), b"%PDF-1.4 scan", "pharmacy_invoice")
    assert result["status"] == "review" and {"fallback_quality", "clear_values"} <= {f["rule"] for f in result["findings"]}


async def test_all_providers_down_is_a_failure_not_a_record():
    a, b = FakeProvider("a", [fail("a", ErrorKind.TRANSIENT)]), FakeProvider("b", [fail("b", ErrorKind.TIMEOUT)])
    svc = service(fake_gateway(a, b))
    result = await run(svc, b"%PDF-1.4 scan", "pharmacy_invoice")
    assert result["status"] == "failed" and result["error"]["providers_tried"] == ["a", "b"] and result["error"]["attempts"] == 2
    assert svc.store.count("pharmacy_invoices") == 0 and svc.store.count("review_queue") == 0
    healthy = FakeProvider("c", [ok("c", GOOD_JSON)])
    svc.gateway = fake_gateway(healthy)
    assert (await run(svc, b"%PDF-1.4 scan", "pharmacy_invoice"))["status"] == "accepted"  # same file, tried again later


async def test_invalid_output_from_every_provider_is_rejected():
    a, b = FakeProvider("a", [ok("a", "sorry, I cannot")]), FakeProvider("b", [ok("b", '{"pharmacy_name": "X"}')])
    svc = service(fake_gateway(a, b))
    result = await run(svc, b"%PDF-1.4 scan", "pharmacy_invoice")
    assert result["status"] == "rejected" and svc.store.count("rejections") == 1 and a.calls == 1 and b.calls == 1


async def test_manual_review_approve_with_correction():
    svc = service()
    result = await run(svc, pdf("pharmacy_invoice_wrong_total.pdf"))
    review_id = result["review_id"]
    with pytest.raises(ValueError):  # a correction that breaks a hard rule cannot be approved
        svc.decide_review(review_id, True, "Asha", {"invoice_date": "2027-05-01"})
    done = svc.decide_review(review_id, True, "Asha", {"total_amount": 163.28}, "Checked with the paper copy")
    assert done["status"] == "accepted" and svc.store.count("pharmacy_invoices") == 1
    with pytest.raises(ValueError):
        svc.decide_review(review_id, True, "Asha")  # no double approval


async def test_manual_review_reject():
    svc = service()
    review_id = (await run(svc, pdf("pharmacy_invoice_injection.pdf")))["review_id"]
    assert svc.decide_review(review_id, False, "Asha")["status"] == "rejected"
    assert svc.store.count("pharmacy_invoices") == 0 and svc.store.reviews() == []


# ---------- security ----------
@pytest.mark.parametrize("data,declared,code", [
    (b"", PDF, "empty_file"),
    (b"\x89PNG\r\n\x1a\n" + b"0" * 10, PDF, "type_mismatch"),
    (b"MZ\x90\x00 windows program", PDF, "unsupported_type"),
    (b"%PDF-1.4 /OpenAction << /S /JavaScript /JS (app.alert(1)) >>", PDF, "active_content"),
    (b"%PDF-1.4 /Encrypt 5 0 R", PDF, "encrypted_pdf"),
    (b"%PDF-1.4" + b"0" * (files.MAX_DOCUMENT + 1), PDF, "file_too_large"),
])
def test_unsafe_files_are_refused(data, declared, code):
    with pytest.raises(files.FileRejected) as caught:
        files.check(data, declared, "x.pdf", {"application/pdf", "image/png"})
    assert caught.value.code == code


def test_file_names_are_cleaned():
    assert files.safe_name("../../etc/passwd") == "passwd" and files.safe_name("a b<script>.pdf") == "a_b_script_.pdf"


def test_redaction():
    text = redact("key sk-abcdef1234567890 Bearer abc.def.ghi123 mail a.b@x.com phone +91 98765 43210 api_key=hello date 2026-12-23")
    for secret in ("sk-abcdef", "abc.def.ghi123", "a.b@x.com", "98765", "hello"):
        assert secret not in text
    assert "2026-12-23" in text
    assert redact({"Authorization": "Bearer x", "nested": {"api_key": "y"}}) == {"Authorization": "[secret]", "nested": {"api_key": "[secret]"}}


async def test_logs_do_not_contain_document_values(caplog):
    caplog.set_level(logging.INFO, logger="extraction")
    await run(service(), pdf("pharmacy_invoice_good.pdf"))
    logged = json.dumps([getattr(r, "fields", {}) for r in caplog.records]) + " ".join(r.getMessage() for r in caplog.records)
    assert caplog.records and "Sunrise" not in logged and "SMS/2026" not in logged and "163.28" not in logged


# ---------- HTTP API ----------
@pytest.fixture
def api(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    import app as server
    monkeypatch.setenv("EXTRACTION_DB", str(tmp_path / "test.db"))
    monkeypatch.setenv("API_TOKENS", "up-token-123:uploader,rev-token-456:reviewer")
    for name in ("AI_PROVIDER", "AI_FALLBACKS", "AI_ROUTES", "OPEN_UPLOADS", "ANTHROPIC_API_KEY", "MODEL_ID", "OPENAI_API_KEY",
                 "OPENAI_MODEL", "GEMINI_API_KEY", "GEMINI_MODEL", "AZURE_DI_KEY", "AZURE_DI_ENDPOINT"):
        monkeypatch.delenv(name, raising=False)  # the developer's own .env must not change the tests
    with TestClient(server.app) as client:
        yield client


PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
UP, REV = {"Authorization": "Bearer up-token-123"}, {"Authorization": "Bearer rev-token-456"}


def test_old_endpoint_keeps_its_contract(api):
    response = api.post("/api/analyze", files={"file": ("strip.png", PNG, "image/png")})
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"is_medical_image", "image_type", "medicines", "notes", "disclaimer"}
    assert body["medicines"][0]["name"] == "Paracetamol" and response.headers["X-Correlation-ID"]
    fake = api.post("/api/analyze", files={"file": ("strip.png", b"not an image", "image/png")})
    assert fake.status_code == 400


def test_extract_and_review_need_the_right_token(api):
    invoice = {"file": ("invoice.pdf", pdf("pharmacy_invoice_wrong_total.pdf"), PDF)}
    assert api.post("/api/extract", files=invoice).status_code == 401
    response = api.post("/api/extract", files=invoice, headers=UP | {"X-Correlation-ID": "my-request-0001"})
    assert response.status_code == 200 and response.json()["status"] == "review"
    assert response.json()["correlation_id"] == "my-request-0001"
    assert api.get("/api/review", headers=UP).status_code == 403
    queue = api.get("/api/review", headers=REV).json()
    assert len(queue) == 1
    trace = api.get("/api/executions/my-request-0001", headers=REV).json()
    assert trace["decision"] == "review" and trace["provider"] == "local"
    decided = api.post(f"/api/review/{queue[0]['id']}", headers=REV, json={"approve": False, "reviewer_name": "Asha"})
    assert decided.status_code == 200 and decided.json()["status"] == "rejected"


def test_bad_upload_and_provider_listing(api):
    response = api.post("/api/extract", files={"file": ("x.pdf", b"%PDF-1.4 /JavaScript", PDF)}, headers=UP)
    assert response.status_code == 400 and response.json()["detail"]["error_code"] == "active_content"
    listing = api.get("/api/providers").json()
    assert "local" in listing["configured"] and "key" not in json.dumps(listing).lower()


def test_only_listed_samples_are_served(api):
    assert any(s["name"] == "rx_clean.png" for s in api.get("/api/samples").json())
    assert api.get("/samples/rx_clean.png").status_code == 200
    for bad in ("make_samples.py", "..%2Fapp.py", "expected.json"):
        assert api.get(f"/samples/{bad}").status_code == 404
