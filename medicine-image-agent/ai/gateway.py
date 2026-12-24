"""The neutral AI wrapper. The only way the application talks to AI.

It picks the providers for a task from configuration, retries only transient failures a bounded number of times,
moves to the next compatible provider when one fails, and records every attempt.
"""

from __future__ import annotations

import asyncio
import random
import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

from ai.contracts import AIProvider, AIRequest, AIResponse, ErrorKind, ProviderError


class OutputRejected(Exception):
    """Raised by the caller's check when an answer is not usable (not JSON, wrong schema, too incomplete)."""

    def __init__(self, code: str, message: str, details: list | None = None):
        super().__init__(message)
        self.code, self.message, self.details = code, message, details or []


@dataclass
class RetryPolicy:
    max_attempts: int = 3          # per provider, the first try included
    base_delay: float = 0.5        # seconds before the first retry
    multiplier: float = 2.0
    max_delay: float = 4.0
    attempt_timeout: float = 30.0  # one call to one provider
    total_timeout: float = 90.0    # the whole request, all providers together
    jitter: bool = True

    def delay(self, attempt: int, hint: float | None = None) -> float:
        wait = min(self.max_delay, self.base_delay * self.multiplier ** (attempt - 1))
        if hint:  # the provider said when to come back; follow it, but never wait longer than the cap
            wait = min(max(wait, hint), self.max_delay)
        return wait * random.uniform(0.5, 1.0) if self.jitter else wait


@dataclass
class Routing:
    primary: str
    fallbacks: list[str] = field(default_factory=list)
    per_task: dict[str, list[str]] = field(default_factory=dict)
    max_providers: int = 3

    def order(self, task: str) -> list[str]:
        names = self.per_task.get(task) or [self.primary, *self.fallbacks]
        unique = list(dict.fromkeys(n for n in names if n))  # a provider is never tried twice, so no loop
        return unique[: self.max_providers]


@dataclass
class Attempt:
    provider: str
    attempt: int
    outcome: str                     # success, error, rejected_output, skipped
    duration_ms: int = 0
    error: dict | None = None
    note: str = ""


@dataclass
class GatewayResult:
    ok: bool
    route: list[str]
    attempts: list[Attempt]
    value: Any = None
    response: AIResponse | None = None
    provider: str | None = None
    fallback_used: bool = False
    error: dict | None = None
    duration_ms: int = 0

    def summary(self) -> dict:
        return {"ok": self.ok, "provider": self.provider, "route": self.route, "fallback_used": self.fallback_used,
                "attempt_count": sum(a.outcome != "skipped" for a in self.attempts), "error": self.error,
                "attempts": [a.__dict__ for a in self.attempts], "duration_ms": self.duration_ms}


class AIGateway:
    def __init__(self, providers: dict[str, AIProvider], routing: Routing, retry: RetryPolicy | None = None,
                 sleep: Callable[[float], Awaitable[None]] = asyncio.sleep):
        self.providers, self.routing, self.retry, self.sleep = providers, routing, retry or RetryPolicy(), sleep

    def available(self) -> list[str]:
        return sorted(self.providers)

    async def execute(self, request: AIRequest, accept: Callable[[AIResponse], Any] | None = None) -> GatewayResult:
        """Run the request on the first provider that gives an acceptable answer.

        `accept` turns a response into the value the caller wants, or raises OutputRejected. Rejected output is not
        retried on the same provider (it would cost money for the same answer) but may move on to the fallback.
        """
        loop = asyncio.get_running_loop()
        start, deadline = time.perf_counter(), loop.time() + self.retry.total_timeout
        route, attempts, failures = self.routing.order(request.task), [], []
        for name in route:
            provider = self.providers.get(name)
            if provider is None:
                attempts.append(Attempt(name, 0, "skipped", note="not configured"))
                continue
            ok, why = provider.supports(request)
            if not ok:  # check the capability before using a provider, primary or fallback
                attempts.append(Attempt(name, 0, "skipped", note=why))
                continue
            for number in range(1, self.retry.max_attempts + 1):
                remaining = deadline - loop.time()
                if remaining <= 0:
                    failures.append(ProviderError(name, ErrorKind.TIMEOUT, "total_timeout", "The total time limit was reached"))
                    return self._failed(route, attempts, failures, start)
                began = time.perf_counter()
                error: ProviderError | None = None
                try:
                    async with asyncio.timeout(min(self.retry.attempt_timeout, remaining)):
                        response = await provider.execute(request)
                    value = accept(response) if accept else response
                except asyncio.CancelledError:
                    attempts.append(Attempt(name, number, "error", _ms(began), {"error_kind": ErrorKind.CANCELLED.value}))
                    raise  # the caller cancelled: stop at once, no retry and no fallback
                except TimeoutError:
                    error = ProviderError(name, ErrorKind.TIMEOUT, "attempt_timeout", f"No answer within {self.retry.attempt_timeout:g} s")
                except ProviderError as failure:
                    error = failure
                except OutputRejected as bad:
                    error = ProviderError(name, ErrorKind.INVALID_OUTPUT, bad.code, bad.message)
                    attempts.append(Attempt(name, number, "rejected_output", _ms(began), error.to_dict() | {"details": bad.details}))
                    failures.append(error)
                    break
                except Exception as bug:  # an adapter bug must not crash the request or be retried
                    error = ProviderError(name, ErrorKind.INVALID_OUTPUT, "adapter_error", type(bug).__name__)
                if error is None:
                    attempts.append(Attempt(name, number, "success", _ms(began)))
                    fallback = any(a.provider != name and a.outcome in ("error", "rejected_output") for a in attempts)  # a retry is not a fallback
                    return GatewayResult(True, route, attempts, value, response, name, fallback, None, _ms(start))
                attempts.append(Attempt(name, number, "error", _ms(began), error.to_dict()))
                if error.retryable and number < self.retry.max_attempts:
                    await self.sleep(min(self.retry.delay(number, error.retry_after), max(deadline - loop.time(), 0)))
                    continue
                failures.append(error)
                break
            if failures and not failures[-1].fallback_eligible:
                break
        return self._failed(route, attempts, failures, start)

    def _failed(self, route, attempts, failures, start) -> GatewayResult:
        if failures:
            last = failures[-1]
            tries = [a for a in attempts if a.provider == last.provider and a.outcome != "skipped"]
            error = last.to_dict() | {"attempts": len(tries), "retried": len(tries) > 1,
                                      "providers_tried": list(dict.fromkeys(a.provider for a in attempts if a.outcome != "skipped"))}
        else:
            error = {"provider": None, "error_kind": ErrorKind.UNSUPPORTED.value, "error_code": "no_provider",
                     "error_message": "No configured provider supports this request", "attempts": 0, "retried": False,
                     "retryable": False, "providers_tried": []}
        return GatewayResult(False, route, attempts, error=error, fallback_used=len(error["providers_tried"]) > 1, duration_ms=_ms(start))


def _ms(began: float) -> int:
    return int((time.perf_counter() - began) * 1000)
