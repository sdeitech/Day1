"""Anthropic adapter (Messages API with JSON schema output). This is the provider the app used before."""

from __future__ import annotations

import httpx

from ai.contracts import AIRequest, AIResponse, Capability, ErrorKind, ProviderError
from ai.providers.base import IMAGES, PDF, HttpProvider, b64, prompt_parts

ERROR_TYPES = {
    "authentication_error": ErrorKind.AUTH, "permission_error": ErrorKind.AUTH, "rate_limit_error": ErrorKind.RATE_LIMITED,
    "overloaded_error": ErrorKind.TRANSIENT, "api_error": ErrorKind.TRANSIENT, "timeout_error": ErrorKind.TIMEOUT,
    "invalid_request_error": ErrorKind.BAD_REQUEST, "not_found_error": ErrorKind.BAD_REQUEST, "request_too_large": ErrorKind.BAD_REQUEST,
}


class AnthropicProvider(HttpProvider):
    name = "anthropic"
    capabilities = frozenset(Capability)
    media_types = IMAGES | {PDF}

    def __init__(self, client: httpx.AsyncClient, api_key: str, model: str, base_url: str = "https://api.anthropic.com"):
        super().__init__(client)
        self.api_key, self.model, self.base_url = api_key, model, base_url.rstrip("/")

    def classify(self, response, body):
        kind, code, message = super().classify(response, body)
        detail = body.get("error") if isinstance(body.get("error"), dict) else {}
        kind = ERROR_TYPES.get(detail.get("type"), kind)
        if "credit balance" in message.lower():
            kind = ErrorKind.QUOTA
        return kind, detail.get("type") or code, message

    def payload(self, request: AIRequest) -> dict:
        system, user = prompt_parts(request)
        content: list[dict] = []
        doc = request.document
        if doc:
            block = "document" if doc.media_type == PDF else "image"
            content.append({"type": block, "source": {"type": "base64", "media_type": doc.media_type, "data": b64(doc.content)}})
        content.append({"type": "text", "text": user})
        body = {"model": self.model, "max_tokens": request.max_output_tokens, "system": system, "messages": [{"role": "user", "content": content}]}
        if request.output_schema is not None:
            body["output_config"] = {"format": {"type": "json_schema", "schema": request.output_schema}}
        return body

    async def execute(self, request: AIRequest) -> AIResponse:
        response = await self.send("POST", f"{self.base_url}/v1/messages", json=self.payload(request),
                                   headers={"x-api-key": self.api_key, "anthropic-version": "2023-06-01"})
        body = self.json_of(response)
        stop = body.get("stop_reason", "")
        if stop == "refusal":
            raise ProviderError(self.name, ErrorKind.REFUSED, "refusal", "The provider declined this document")
        if stop == "max_tokens":
            raise ProviderError(self.name, ErrorKind.INVALID_OUTPUT, "truncated", "The answer was cut off")
        text = "".join(block.get("text", "") for block in body.get("content", []) if block.get("type") == "text")
        return AIResponse(self.name, body.get("model", self.model), text=text, usage=body.get("usage", {}), finish_reason=stop)
