"""Tool registry + executor.

Every tool call from Claude goes through ``ToolRegistry.execute``:
  1. unknown-tool check
  2. input validation (pydantic) -> structured validation_error for the model
  3. handler execution with automatic retry/backoff for transient provider
     outages (only for idempotent tools; holds are never blindly retried)
  4. error translation into structured, model-readable tool results
"""
from __future__ import annotations

import logging
import time
from typing import Any, Callable, Iterable

from pydantic import ValidationError

from utils.errors import GuardrailViolation, ProviderError, ProviderUnavailableError

from .base import ToolContext, ToolOutcome, ToolSpec

logger = logging.getLogger(__name__)


def _error(error_type: str, message: str, *, retryable: bool = False,
           details: dict | None = None) -> ToolOutcome:
    content: dict[str, Any] = {"ok": False, "error": {
        "type": error_type, "message": message, "retryable": retryable}}
    if details:
        content["error"]["details"] = details
    return ToolOutcome(content=content, is_error=True)


class ToolRegistry:
    def __init__(self, specs: Iterable[ToolSpec], *, retry_attempts: int = 2,
                 backoff_seconds: float = 0.3, sleep: Callable[[float], None] = time.sleep):
        self._specs = {s.name: s for s in specs}
        self.retry_attempts = retry_attempts
        self.backoff_seconds = backoff_seconds
        self._sleep = sleep

    @property
    def names(self) -> list[str]:
        return list(self._specs)

    def api_tools(self, *, strict: bool) -> list[dict]:
        # deterministic order keeps the prompt-cache prefix stable
        return [self._specs[n].to_api(strict=strict) for n in sorted(self._specs)]

    def execute(self, name: str, raw_input: Any, ctx: ToolContext) -> ToolOutcome:
        spec = self._specs.get(name)
        if spec is None:
            return _error("unknown_tool", f"No tool named '{name}'. Available: "
                                          f"{', '.join(sorted(self._specs))}.")
        try:
            parsed = spec.input_model.model_validate(raw_input if isinstance(raw_input, dict)
                                                     else {})
        except ValidationError as exc:
            problems = [{"field": ".".join(str(p) for p in err["loc"]) or "(input)",
                         "problem": err["msg"]} for err in exc.errors(include_url=False)]
            ctx.record("validation_error", tool=name, problems=problems)
            return _error("validation_error",
                          "The tool input is invalid. Fix these fields (ask the user if the "
                          "value came from them) and call the tool again.",
                          details={"problems": problems})

        attempts = 1 + (self.retry_attempts if spec.idempotent else 0)
        for attempt in range(1, attempts + 1):
            try:
                return ToolOutcome(content=spec.handler(ctx, parsed))
            except ProviderUnavailableError as exc:
                logger.warning("tool %s: provider unavailable (attempt %d/%d): %s",
                               name, attempt, attempts, exc)
                if attempt < attempts:
                    self._sleep(self.backoff_seconds * (2 ** (attempt - 1)))
                    continue
                ctx.record("provider_unavailable", tool=name, attempts=attempt)
                return _error(exc.code, f"{exc.message}. Nothing was changed by this call.",
                              retryable=True, details={"attempts": attempt})
            except GuardrailViolation as exc:
                ctx.record("guardrail_blocked", tool=name, message=exc.message)
                return _error(exc.code, exc.message)
            except ProviderError as exc:
                return _error(exc.code, exc.message, details=exc.details or None)
            except Exception:  # never let a tool bug crash the agent loop
                logger.exception("tool %s crashed", name)
                return _error("internal_error", "The tool failed unexpectedly. Tell the user "
                                                "there was a technical problem.")
        raise AssertionError("unreachable")  # pragma: no cover


def build_default_registry(*, retry_attempts: int = 2, backoff_seconds: float = 0.3,
                           sleep: Callable[[float], None] = time.sleep) -> ToolRegistry:
    from . import booking_tools, clinic_tools, florist_tools

    return ToolRegistry([*clinic_tools.SPECS, *florist_tools.SPECS, *booking_tools.SPECS],
                        retry_attempts=retry_attempts, backoff_seconds=backoff_seconds,
                        sleep=sleep)
