"""Domain errors and a uniform API error format."""
from __future__ import annotations


class DomainError(Exception):
    """Business-rule violation. `code` is machine readable and safe to show to the LLM and clients."""

    status_code = 400

    def __init__(self, code: str, message: str, *, status_code: int | None = None, details: dict | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}
        if status_code is not None:
            self.status_code = status_code


class NotFoundError(DomainError):
    status_code = 404


class ConflictError(DomainError):
    status_code = 409


class AuthorizationError(DomainError):
    status_code = 403


class ProviderError(Exception):
    """An upstream AI provider (STT / LLM / TTS) failed."""

    def __init__(self, stage: str, message: str):
        super().__init__(f"{stage}: {message}")
        self.stage = stage
        self.message = message
