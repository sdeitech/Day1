"""Exception hierarchy shared across layers.

Provider (service) errors are translated into structured tool results by the
tool executor so Claude can reason about them; agent errors are translated
into HTTP responses by the Django views.
"""
from __future__ import annotations


class AppError(Exception):
    """Base class for all application errors."""

    code = "app_error"

    def __init__(self, message: str, *, details: dict | None = None):
        super().__init__(message)
        self.message = message
        self.details = details or {}


# ---- Provider / service layer ------------------------------------------------
class ProviderError(AppError):
    """Base class for errors raised by booking provider services."""

    code = "provider_error"
    retryable = False


class NotFoundError(ProviderError):
    code = "not_found"


class BusinessRuleError(ProviderError):
    """The request is well-formed but violates a business rule
    (slot taken, out of stock, date in the past, ...)."""

    code = "business_rule_violation"


class ProviderUnavailableError(ProviderError):
    """Transient upstream failure (timeout, 5xx). Safe to retry."""

    code = "provider_unavailable"
    retryable = True


# ---- Agent layer ---------------------------------------------------------------
class GuardrailViolation(AppError):
    code = "guardrail_violation"


class LLMServiceError(AppError):
    """The language-model service failed in a way the agent cannot recover from."""

    code = "llm_unavailable"

    def __init__(self, message: str, *, user_message: str, retryable: bool = True,
                 details: dict | None = None):
        super().__init__(message, details=details)
        self.user_message = user_message
        self.retryable = retryable


class VerificationError(ProviderError):
    """A booking was executed but the stored record does not match what the user approved."""

    code = "verification_failed"
