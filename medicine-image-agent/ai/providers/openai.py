"""OpenAI adapter (Chat Completions API with JSON schema output)."""

from __future__ import annotations

import httpx

from ai.contracts import AIRequest, AIResponse, Capability, ErrorKind, ProviderError
from ai.providers.base import IMAGES, PDF, HttpProvider, b64, prompt_parts


class OpenAIProvider(HttpProvider):
    name = "openai"
    capabilities = frozenset(Capability)
    media_types = IMAGES | {PDF}

    def __init__(self, client: httpx.AsyncClient, api_key: str, model: str, base_url: str = "https://api.openai.com/v1"):
        super().__init__(client)
        self.api_key, self.model, self.base_url = api_key, model, base_url.rstrip("/")

    def classify(self, response, body):
        kind, code, message = super().classify(response, body)
        detail = body.get("error") if isinstance(body.get("error"), dict) else {}
        if detail.get("code") == "insufficient_quota":
            return ErrorKind.QUOTA, "insufficient_quota", message
        return kind, detail.get("code") or code, message

    def payload(self, request: AIRequest) -> dict:
        system, user = prompt_parts(request)
        content: list[dict] = [{"type": "text", "text": user}]
        doc = request.document
        if doc and doc.media_type == PDF:
            content.append({"type": "file", "file": {"filename": "document.pdf", "file_data": f"data:{PDF};base64,{b64(doc.content)}"}})
        elif doc:
            content.append({"type": "image_url", "image_url": {"url": f"data:{doc.media_type};base64,{b64(doc.content)}"}})
        body = {"model": self.model, "max_completion_tokens": request.max_output_tokens,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": content}]}
        if request.output_schema is not None:
            body["response_format"] = {"type": "json_schema", "json_schema": {"name": request.task, "schema": request.output_schema, "strict": True}}
        return body

    async def execute(self, request: AIRequest) -> AIResponse:
        response = await self.send("POST", f"{self.base_url}/chat/completions", json=self.payload(request),
                                   headers={"Authorization": f"Bearer {self.api_key}"})
        body = self.json_of(response)
        try:
            choice = body["choices"][0]
            message = choice["message"]
        except (KeyError, IndexError, TypeError):
            raise ProviderError(self.name, ErrorKind.INVALID_OUTPUT, "no_choice", "The answer had no message") from None
        if message.get("refusal") or choice.get("finish_reason") == "content_filter":
            raise ProviderError(self.name, ErrorKind.REFUSED, "refusal", "The provider declined this document")
        if choice.get("finish_reason") == "length":
            raise ProviderError(self.name, ErrorKind.INVALID_OUTPUT, "truncated", "The answer was cut off")
        return AIResponse(self.name, body.get("model", self.model), text=message.get("content"),
                          usage=body.get("usage", {}), finish_reason=choice.get("finish_reason", ""))
