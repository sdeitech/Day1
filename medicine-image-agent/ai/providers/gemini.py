"""Google Gemini adapter (generateContent with JSON output)."""

from __future__ import annotations

import httpx

from ai.contracts import AIRequest, AIResponse, Capability, ErrorKind, ProviderError
from ai.providers.base import IMAGES, PDF, HttpProvider, b64, prompt_parts

BLOCKED = {"SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"}


class GeminiProvider(HttpProvider):
    name = "gemini"
    capabilities = frozenset(Capability)
    media_types = IMAGES | {PDF}

    def __init__(self, client: httpx.AsyncClient, api_key: str, model: str,
                 base_url: str = "https://generativelanguage.googleapis.com/v1beta"):
        super().__init__(client)
        self.api_key, self.model, self.base_url = api_key, model, base_url.rstrip("/")

    def classify(self, response, body):
        kind, code, message = super().classify(response, body)
        detail = body.get("error") if isinstance(body.get("error"), dict) else {}
        text = str(detail)
        if "API_KEY_INVALID" in text or "API key not valid" in text:
            return ErrorKind.AUTH, "api_key_invalid", message
        return kind, detail.get("status") or code, message

    def payload(self, request: AIRequest) -> dict:
        system, user = prompt_parts(request, schema_in_text=True)
        parts: list[dict] = []
        if request.document:
            parts.append({"inlineData": {"mimeType": request.document.media_type, "data": b64(request.document.content)}})
        parts.append({"text": user})
        # newer Gemini models spend output tokens on thinking first, so a small limit would cut the answer off
        config: dict = {"maxOutputTokens": max(request.max_output_tokens, 4096)}
        if request.output_schema is not None:
            config["responseMimeType"] = "application/json"
        return {"systemInstruction": {"parts": [{"text": system}]}, "contents": [{"role": "user", "parts": parts}], "generationConfig": config}

    async def execute(self, request: AIRequest) -> AIResponse:
        response = await self.send("POST", f"{self.base_url}/models/{self.model}:generateContent", json=self.payload(request),
                                   headers={"x-goog-api-key": self.api_key})
        body = self.json_of(response)
        if body.get("promptFeedback", {}).get("blockReason"):
            raise ProviderError(self.name, ErrorKind.REFUSED, "blocked", f"Blocked: {body['promptFeedback']['blockReason']}")
        candidates = body.get("candidates") or []
        if not candidates:
            raise ProviderError(self.name, ErrorKind.INVALID_OUTPUT, "no_candidate", "The answer was empty")
        first = candidates[0]
        reason = first.get("finishReason", "")
        if reason in BLOCKED:
            raise ProviderError(self.name, ErrorKind.REFUSED, reason.lower(), "The provider declined this document")
        if reason == "MAX_TOKENS":
            raise ProviderError(self.name, ErrorKind.INVALID_OUTPUT, "truncated", "The answer was cut off")
        text = "".join(part.get("text", "") for part in first.get("content", {}).get("parts", []))
        return AIResponse(self.name, body.get("modelVersion", self.model), text=text, usage=body.get("usageMetadata", {}), finish_reason=reason)
