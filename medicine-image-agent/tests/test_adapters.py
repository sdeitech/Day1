"""Each adapter against a mocked provider API: request format, authentication, response mapping and error mapping."""

import json

import httpx
import pytest

from ai.contracts import AIRequest, Capability, Document, ErrorKind, ProviderError
from ai.providers.anthropic import AnthropicProvider
from ai.providers.azure import AzureDocumentProvider
from ai.providers.gemini import GeminiProvider
from ai.providers.openai import OpenAIProvider
from extraction.schemas import INVOICE_SCHEMA

pytestmark = pytest.mark.anyio
KEY = "sk-test-key-123456789"
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 20


def request(media="image/png", task="pharmacy_invoice", capability=Capability.DOCUMENT_EXTRACTION):
    return AIRequest("cid-12345678", capability, task, "Extract.", INVOICE_SCHEMA, Document(PNG if media == "image/png" else b"%PDF-1.4", media), "Go")


def client(handler):
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def expect(provider, kind):
    with pytest.raises(ProviderError) as caught:
        await provider.execute(request())
    assert caught.value.kind == kind
    assert KEY not in str(caught.value)  # credentials never appear in errors
    return caught.value


# ---------- OpenAI ----------
async def test_openai_request_and_answer():
    seen = {}

    def handler(req: httpx.Request):
        seen["auth"], seen["body"] = req.headers["authorization"], json.loads(req.content)
        return httpx.Response(200, json={"model": "m1", "choices": [{"finish_reason": "stop", "message": {"content": '{"a": 1}'}}]})

    answer = await OpenAIProvider(client(handler), KEY, "m1").execute(request())
    assert seen["auth"] == f"Bearer {KEY}"
    assert seen["body"]["response_format"]["json_schema"]["strict"] is True
    assert seen["body"]["messages"][1]["content"][1]["image_url"]["url"].startswith("data:image/png;base64,")
    assert answer.text == '{"a": 1}' and answer.provider == "openai"


@pytest.mark.parametrize("status,body,headers,kind", [
    (401, {"error": {"message": "bad key", "code": "invalid_api_key"}}, {}, ErrorKind.AUTH),
    (429, {"error": {"message": "slow down"}}, {"retry-after": "2"}, ErrorKind.RATE_LIMITED),
    (429, {"error": {"message": "no money", "code": "insufficient_quota"}}, {}, ErrorKind.QUOTA),
    (500, {"error": {"message": "oops"}}, {}, ErrorKind.TRANSIENT),
    (400, {"error": {"message": "bad request"}}, {}, ErrorKind.BAD_REQUEST),
])
async def test_openai_errors(status, body, headers, kind):
    error = await expect(OpenAIProvider(client(lambda r: httpx.Response(status, json=body, headers=headers)), KEY, "m1"), kind)
    assert error.retryable == (kind in (ErrorKind.RATE_LIMITED, ErrorKind.TRANSIENT))
    if headers:
        assert error.retry_after == 2


async def test_openai_refusal_cut_off_and_timeout():
    refuse = lambda r: httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"refusal": "no", "content": None}}]})
    await expect(OpenAIProvider(client(refuse), KEY, "m1"), ErrorKind.REFUSED)
    cut = lambda r: httpx.Response(200, json={"choices": [{"finish_reason": "length", "message": {"content": "{"}}]})
    await expect(OpenAIProvider(client(cut), KEY, "m1"), ErrorKind.INVALID_OUTPUT)

    def slow(r):
        raise httpx.ReadTimeout("slow", request=r)
    await expect(OpenAIProvider(client(slow), KEY, "m1"), ErrorKind.TIMEOUT)

    def down(r):
        raise httpx.ConnectError("down", request=r)
    await expect(OpenAIProvider(client(down), KEY, "m1"), ErrorKind.TRANSIENT)


# ---------- Gemini ----------
async def test_gemini_request_and_answer():
    seen = {}

    def handler(req):
        seen["key"], seen["url"], seen["body"] = req.headers["x-goog-api-key"], str(req.url), json.loads(req.content)
        return httpx.Response(200, json={"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": '{"b": 2}'}]}}]})

    answer = await GeminiProvider(client(handler), KEY, "g1").execute(request())
    assert seen["key"] == KEY and seen["url"].endswith("/models/g1:generateContent")
    parts = seen["body"]["contents"][0]["parts"]
    assert parts[0]["inlineData"]["mimeType"] == "image/png" and "pharmacy_name" in parts[1]["text"]  # schema sent in the prompt
    assert seen["body"]["generationConfig"]["responseMimeType"] == "application/json"
    assert answer.text == '{"b": 2}'


async def test_gemini_errors():
    bad_key = lambda r: httpx.Response(400, json={"error": {"code": 400, "message": "API key not valid.", "status": "INVALID_ARGUMENT"}})
    await expect(GeminiProvider(client(bad_key), KEY, "g1"), ErrorKind.AUTH)
    blocked = lambda r: httpx.Response(200, json={"promptFeedback": {"blockReason": "SAFETY"}})
    await expect(GeminiProvider(client(blocked), KEY, "g1"), ErrorKind.REFUSED)
    cut = lambda r: httpx.Response(200, json={"candidates": [{"finishReason": "MAX_TOKENS", "content": {"parts": [{"text": "{"}]}}]})
    await expect(GeminiProvider(client(cut), KEY, "g1"), ErrorKind.INVALID_OUTPUT)
    busy = lambda r: httpx.Response(503, json={"error": {"code": 503, "message": "busy", "status": "UNAVAILABLE"}})
    await expect(GeminiProvider(client(busy), KEY, "g1"), ErrorKind.TRANSIENT)


# ---------- Anthropic ----------
async def test_anthropic_request_and_answer():
    seen = {}

    def handler(req):
        seen["headers"], seen["body"] = req.headers, json.loads(req.content)
        return httpx.Response(200, json={"model": "x", "stop_reason": "end_turn", "content": [{"type": "text", "text": '{"c": 3}'}]})

    pdf = AIRequest("cid-12345678", Capability.DOCUMENT_EXTRACTION, "contract", "Extract.", INVOICE_SCHEMA, Document(b"%PDF-1.4", "application/pdf"))
    answer = await AnthropicProvider(client(handler), KEY, "x").execute(pdf)
    assert seen["headers"]["x-api-key"] == KEY and seen["headers"]["anthropic-version"]
    assert seen["body"]["messages"][0]["content"][0]["type"] == "document"
    assert seen["body"]["output_config"]["format"]["type"] == "json_schema"
    assert answer.text == '{"c": 3}'


async def test_anthropic_errors():
    overloaded = lambda r: httpx.Response(529, json={"type": "error", "error": {"type": "overloaded_error", "message": "busy"}})
    await expect(AnthropicProvider(client(overloaded), KEY, "x"), ErrorKind.TRANSIENT)
    credit = lambda r: httpx.Response(400, json={"type": "error", "error": {"type": "invalid_request_error", "message": "Your credit balance is too low"}})
    await expect(AnthropicProvider(client(credit), KEY, "x"), ErrorKind.QUOTA)
    refusal = lambda r: httpx.Response(200, json={"stop_reason": "refusal", "content": []})
    await expect(AnthropicProvider(client(refusal), KEY, "x"), ErrorKind.REFUSED)


# ---------- Azure ----------
INVOICE_RESULT = {"status": "succeeded", "analyzeResult": {"documents": [{"fields": {
    "VendorName": {"valueString": "City Pharmacy", "confidence": 0.95},
    "InvoiceId": {"valueString": "CP-77", "confidence": 0.9},
    "InvoiceDate": {"valueDate": "2026-12-01", "confidence": 0.97},
    "InvoiceTotal": {"valueCurrency": {"amount": 118.0, "currencyCode": "INR"}, "confidence": 0.6},
    "SubTotal": {"valueCurrency": {"amount": 100.0}}, "TotalTax": {"valueCurrency": {"amount": 18.0}},
    "Items": {"valueArray": [{"valueObject": {"Description": {"valueString": "Cetirizine"}, "Quantity": {"valueNumber": 2},
                                              "UnitPrice": {"valueCurrency": {"amount": 50}}, "Amount": {"valueCurrency": {"amount": 100}}}}]}}}]}}


async def test_azure_polls_and_maps_fields():
    polls = []

    def handler(req):
        if req.method == "POST":
            assert req.headers["ocp-apim-subscription-key"] == KEY and "prebuilt-invoice" in str(req.url)
            return httpx.Response(202, headers={"operation-location": "https://az.example/operations/1"})
        polls.append(1)
        return httpx.Response(200, json={"status": "running"} if len(polls) == 1 else INVOICE_RESULT)

    async def no_wait(_):
        return None

    azure = AzureDocumentProvider(client(handler), "https://az.example", KEY, sleep=no_wait)
    answer = await azure.execute(request("application/pdf"))
    assert len(polls) == 2
    assert answer.data["pharmacy_name"] == "City Pharmacy" and answer.data["total_amount"] == 118.0 and answer.data["currency"] == "INR"
    assert answer.data["line_items"][0]["quantity"] == 2 and answer.confidence["total_amount"] == 0.6


async def test_azure_capabilities_and_failure():
    azure = AzureDocumentProvider(client(lambda r: httpx.Response(500)), "https://az.example", KEY)
    assert azure.supports(request("application/pdf", "contract"))[0]
    assert not azure.supports(request("application/pdf", "medicine_label", Capability.STRUCTURED_OUTPUT))[0]
    assert not azure.supports(request("application/pdf", "classify", Capability.CLASSIFICATION))[0]

    def failed(req):
        if req.method == "POST":
            return httpx.Response(202, headers={"operation-location": "https://az.example/operations/2"})
        return httpx.Response(200, json={"status": "failed", "error": {"code": "InvalidContent", "message": "corrupt"}})

    await expect(AzureDocumentProvider(client(failed), "https://az.example", KEY), ErrorKind.BAD_REQUEST)
