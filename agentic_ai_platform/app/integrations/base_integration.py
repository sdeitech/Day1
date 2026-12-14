"""Shared integration code: an HTTP client with timeouts and safe retries, and the sandbox booking store."""
from __future__ import annotations

import hashlib
import logging
import threading
import time
from typing import Any

import httpx

log = logging.getLogger(__name__)

TRANSIENT_STATUS = {429, 500, 502, 503, 504}


class IntegrationError(Exception):
    def __init__(self, message: str, transient: bool = False):
        super().__init__(message)
        self.transient = transient


class BaseIntegration:
    """Subclass per provider. Only GET (idempotent) requests are retried automatically."""

    provider_name = "base"

    def __init__(self, timeout: float = 10.0, max_retries: int = 2, transport: httpx.BaseTransport | None = None):
        self.timeout = timeout
        self.max_retries = max_retries
        self._client = httpx.Client(timeout=timeout, transport=transport, headers={"User-Agent": "agentic-ai-platform/0.1"})

    def get_json(self, url: str, params: dict[str, Any] | None = None, headers: dict[str, str] | None = None) -> Any:
        attempt = 0
        while True:
            try:
                resp = self._client.get(url, params=params, headers=headers)
                if resp.status_code in TRANSIENT_STATUS:
                    raise IntegrationError(f"{self.provider_name} returned {resp.status_code}", transient=True)
                if resp.status_code >= 400:
                    raise IntegrationError(f"{self.provider_name} returned {resp.status_code}: {resp.text[:200]}")
                return resp.json()
            except (httpx.TimeoutException, httpx.TransportError) as e:
                err = IntegrationError(f"{self.provider_name} unreachable: {e.__class__.__name__}", transient=True)
            except IntegrationError as e:
                err = e
            except ValueError as e:
                raise IntegrationError(f"{self.provider_name} returned invalid JSON") from e
            if not err.transient or attempt >= self.max_retries:
                raise err
            attempt += 1
            backoff = 0.5 * (2 ** (attempt - 1))
            log.info("Retrying %s in %.1fs (%s)", self.provider_name, backoff, err)
            time.sleep(backoff)


class SandboxBookingStore:
    """In-memory booking records for the sandbox providers. Honours idempotency keys the way a real
    provider must: the same key always returns the same booking instead of creating a second one."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._by_key: dict[str, dict] = {}
        self._by_id: dict[str, dict] = {}

    def create(self, idempotency_key: str, record: dict) -> dict:
        with self._lock:
            if idempotency_key in self._by_key:
                return self._by_key[idempotency_key]
            conf = "SBX-" + hashlib.sha256(idempotency_key.encode()).hexdigest()[:10].upper()
            rec = {**record, "confirmation_id": conf, "status": "confirmed", "sandbox": True}
            self._by_key[idempotency_key] = self._by_id[conf] = rec
            return rec

    def get(self, confirmation_id: str) -> dict:
        with self._lock:
            rec = self._by_id.get(confirmation_id)
        if not rec:
            raise IntegrationError("Provider has no record of this booking")
        return rec


def stable_number(*parts: str) -> int:
    """Deterministic pseudo-random number, so sandbox availability is the same on every run."""
    return int(hashlib.sha256("|".join(parts).lower().encode()).hexdigest()[:8], 16)
