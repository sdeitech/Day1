"""Thin wrapper around the Anthropic SDK.

* Credentials come from the environment (ANTHROPIC_API_KEY or an
  ``ant auth login`` profile) - never from code.
* Adaptive thinking + explicit effort (Claude Opus 5.5 defaults effort to medium).
* Server-side refusal fallback (``fallbacks="default"``) unless disabled.
* SDK errors are translated into ``LLMServiceError`` with a user-safe message.
"""
from __future__ import annotations

import logging
from typing import Any, Protocol

import anthropic

from utils.errors import LLMServiceError

from .config import AgentConfig

logger = logging.getLogger(__name__)

FALLBACK_BETA = "server-side-fallback-2026-07-01"


class LLMClient(Protocol):
    """Anything that can produce a Claude Messages-API response."""

    def create_message(self, *, system: list[dict], tools: list[dict],
                       messages: list[dict]) -> Any: ...


class AnthropicLLMClient:
    def __init__(self, config: AgentConfig, client: anthropic.Anthropic | None = None):
        self.config = config
        self._client = client  # created lazily so the app boots without credentials

    @property
    def client(self) -> anthropic.Anthropic:
        if self._client is None:
            self._client = anthropic.Anthropic(timeout=float(self.config.timeout_seconds),
                                               max_retries=self.config.max_retries)
        return self._client

    def create_message(self, *, system: list[dict], tools: list[dict],
                       messages: list[dict]) -> Any:
        cfg = self.config
        params: dict[str, Any] = {
            "model": cfg.model,
            "max_tokens": cfg.max_tokens,
            "system": system,
            "tools": tools,
            "messages": messages,
            "thinking": {"type": "adaptive", "display": cfg.thinking_display},
            "output_config": {"effort": cfg.effort},
            "cache_control": {"type": "ephemeral"},  # cache the growing conversation prefix
        }
        try:
            if cfg.fallbacks == "default":
                response = self.client.beta.messages.create(
                    betas=[FALLBACK_BETA], fallbacks="default", **params)
            else:
                response = self.client.messages.create(**params)
        except anthropic.AuthenticationError as exc:
            raise LLMServiceError(
                f"Anthropic authentication failed: {exc.message}",
                user_message=("The assistant is not configured correctly (AI service "
                              "credentials). Please contact support."),
                retryable=False) from exc
        except anthropic.PermissionDeniedError as exc:
            raise LLMServiceError(f"Anthropic permission denied: {exc.message}",
                                  user_message="The assistant is not permitted to use the AI "
                                               "service right now. Please contact support.",
                                  retryable=False) from exc
        except anthropic.BadRequestError as exc:
            logger.error("Claude rejected the request (400): %s", exc.message)
            raise LLMServiceError(f"Bad request to Claude: {exc.message}",
                                  user_message="Something went wrong while processing your "
                                               "message. Please try rephrasing it.",
                                  retryable=False) from exc
        except anthropic.RateLimitError as exc:
            raise LLMServiceError("Rate limited by Anthropic after retries",
                                  user_message="The assistant is very busy right now. Please "
                                               "try again in a minute.") from exc
        except anthropic.APITimeoutError as exc:
            raise LLMServiceError("Claude request timed out",
                                  user_message="The assistant took too long to respond. "
                                               "Please try again.") from exc
        except anthropic.APIConnectionError as exc:
            raise LLMServiceError("Could not reach Anthropic API",
                                  user_message="The assistant can't reach its AI service right "
                                               "now. Please try again shortly.") from exc
        except anthropic.APIStatusError as exc:
            raise LLMServiceError(f"Anthropic API error {exc.status_code}: {exc.message}",
                                  user_message="The AI service had a temporary problem. "
                                               "Please try again.",
                                  retryable=exc.status_code >= 500) from exc
        except TypeError as exc:
            # Raised by the SDK before any request when no credentials are configured.
            if "authentication" not in str(exc).lower():
                raise
            logger.error("No Anthropic credentials configured: set ANTHROPIC_API_KEY or run "
                         "`ant auth login`.")
            raise LLMServiceError(
                "No Anthropic credentials configured",
                user_message=("The assistant is not configured correctly (AI service "
                              "credentials). Please contact support."),
                retryable=False) from exc
        except anthropic.AnthropicError as exc:
            raise LLMServiceError(f"Anthropic SDK error: {exc}",
                                  user_message="The AI service had a problem. Please try "
                                               "again.") from exc
        logger.info("claude call model=%s stop=%s request_id=%s in=%s out=%s cache_read=%s",
                    getattr(response, "model", cfg.model), response.stop_reason,
                    getattr(response, "_request_id", None),
                    getattr(response.usage, "input_tokens", None),
                    getattr(response.usage, "output_tokens", None),
                    getattr(response.usage, "cache_read_input_tokens", None))
        return response
