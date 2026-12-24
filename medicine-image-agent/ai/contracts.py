"""The common language between the application and every AI provider.

Business code builds an AIRequest and gets back an AIResponse or a ProviderError.
It never sees a provider's own request, response or exception types.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class Capability(str, Enum):
    OCR = "ocr"                                  # plain text from a document
    DOCUMENT_EXTRACTION = "document_extraction"  # fields from a document, as JSON
    STRUCTURED_OUTPUT = "structured_output"      # JSON that follows a given schema
    CLASSIFICATION = "classification"            # which kind of document is this
    TEXT_PROCESSING = "text_processing"          # free text in, text out


class ErrorKind(str, Enum):
    TRANSIENT = "transient"            # 5xx, overloaded, connection dropped
    RATE_LIMITED = "rate_limited"      # 429, try again later
    TIMEOUT = "timeout"
    AUTH = "auth"                      # missing or invalid credentials
    BAD_REQUEST = "bad_request"        # the provider did not accept our request
    UNSUPPORTED = "unsupported"        # this provider cannot do this task or file type
    REFUSED = "refused"                # the provider declined, for example a safety block
    QUOTA = "quota"                    # account limit reached; waiting will not help
    INVALID_OUTPUT = "invalid_output"  # answer missing, cut off, not JSON or not the schema
    CANCELLED = "cancelled"            # the caller stopped the request


RETRYABLE = {ErrorKind.TRANSIENT, ErrorKind.RATE_LIMITED, ErrorKind.TIMEOUT}
NO_FALLBACK = {ErrorKind.CANCELLED}  # every other failure may move on to another provider


@dataclass
class Document:
    content: bytes
    media_type: str
    filename: str = "document"


@dataclass
class AIRequest:
    correlation_id: str
    capability: Capability
    task: str                                    # e.g. "pharmacy_invoice", "contract", "medicine_label"
    instructions: str = ""
    output_schema: dict | None = None            # simple JSON schema the answer must follow
    document: Document | None = None
    text: str | None = None
    max_output_tokens: int = 4096


@dataclass
class AIResponse:
    provider: str
    model: str
    text: str | None = None                      # raw text answer (LLM providers)
    data: dict | None = None                     # structured answer already mapped by the adapter (e.g. Azure fields)
    confidence: dict[str, float] = field(default_factory=dict)  # per field, when the provider gives it
    usage: dict[str, Any] = field(default_factory=dict)
    finish_reason: str = ""


class ProviderError(Exception):
    def __init__(self, provider: str, kind: ErrorKind, code: str, message: str, status: int | None = None, retry_after: float | None = None):
        super().__init__(f"{provider}: {kind.value} ({code}) {message}")
        self.provider, self.kind, self.code, self.message = provider, kind, code, message
        self.status, self.retry_after = status, retry_after

    @property
    def retryable(self) -> bool:
        return self.kind in RETRYABLE

    @property
    def fallback_eligible(self) -> bool:
        return self.kind not in NO_FALLBACK

    def to_dict(self) -> dict:
        return {"provider": self.provider, "error_kind": self.kind.value, "error_code": self.code,
                "error_message": self.message, "http_status": self.status, "retryable": self.retryable}


class AIProvider(ABC):
    """Every adapter implements this. Nothing else about a provider is visible outside its adapter."""

    name: str = ""
    capabilities: frozenset[Capability] = frozenset()
    media_types: frozenset[str] = frozenset()
    tasks: frozenset[str] | None = None  # None means any task

    def supports(self, request: AIRequest) -> tuple[bool, str]:
        if request.capability not in self.capabilities:
            return False, f"does not offer {request.capability.value}"
        if self.tasks is not None and request.task not in self.tasks:
            return False, f"has no model for {request.task}"
        if request.document and request.document.media_type not in self.media_types:
            return False, f"cannot read {request.document.media_type}"
        return True, ""

    @abstractmethod
    async def execute(self, request: AIRequest) -> AIResponse:
        """Send the request and return a common response, or raise ProviderError."""
