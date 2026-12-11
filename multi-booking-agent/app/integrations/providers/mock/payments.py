"""MOCK payment provider (tokenized). Moves no real money."""
from __future__ import annotations

import hashlib

PROVIDER_KEY = "mock_payments"


def _ref(kind: str, idempotency_key: str) -> str:
    # Deterministic per idempotency key, so a retried call returns the same reference.
    return f"MOCK-PAY-{kind}-{hashlib.sha256(idempotency_key.encode()).hexdigest()[:10].upper()}"


class MockPayments:
    provider_key = PROVIDER_KEY
    is_mock = True

    async def authorize(self, token: str, amount_minor: int, currency: str, idempotency_key: str) -> str:
        if not token.startswith("mock_tok_"):
            raise ValueError("unknown payment token")
        return _ref("AUTH", idempotency_key)

    async def capture(self, auth_ref: str, idempotency_key: str) -> str:
        return _ref("CAP", idempotency_key)

    async def void(self, auth_ref: str, idempotency_key: str) -> str:
        return _ref("VOID", idempotency_key)

    async def refund(self, capture_ref: str, amount_minor: int, idempotency_key: str) -> str:
        return _ref("REF", idempotency_key)


payments = MockPayments()
