"""Async retry manager with exponential backoff and timeout enforcement."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

from app.core.exceptions import ToolExecutionError, ToolTimeoutError
from app.tools.base import RetryPolicy


class RetryManager:
    """Executes async tool coroutines with timeouts and bounded exponential backoff."""

    @staticmethod
    async def execute_with_retry(
        fn: Callable[[], Awaitable[dict[str, Any]]],
        *,
        timeout_seconds: float,
        policy: RetryPolicy,
        on_retry: Callable[[int, Exception], None] | None = None,
    ) -> tuple[dict[str, Any], int]:
        attempts = 0
        while True:
            try:
                result = await asyncio.wait_for(fn(), timeout=timeout_seconds)
                return result, attempts
            except TimeoutError as exc:
                err: Exception = ToolTimeoutError(f"Tool execution timed out after {timeout_seconds}s.")
                retryable = attempts < policy.max_retries
                if not retryable:
                    raise err from exc
            except ToolExecutionError as exc:
                err = exc
                if not exc.retryable or attempts >= policy.max_retries:
                    raise
            attempts += 1
            if on_retry:
                on_retry(attempts, err)
            await asyncio.sleep(policy.backoff_seconds * (2 ** (attempts - 1)))
