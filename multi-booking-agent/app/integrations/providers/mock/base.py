"""Shared behaviour of MOCK provider adapters: persistent records, idempotency, fault injection.

Fault modes (set through the dev API, consumed one at a time):
  unavailable_on_execute  - provider rejects the create/change
  timeout_before_commit   - request "times out" and nothing was stored
  timeout_after_commit    - record IS stored, but the response is lost (ambiguous)
  verify_mismatch         - provider stores different details than requested
  price_change            - next quote is 10% higher (used during revalidation)
"""
from __future__ import annotations

from typing import Any, Literal

from app.db import all_rows, execute, jb, one, tx
from app.integrations.contracts import (
    AdapterCapabilities, ProviderAdapter, ProviderBookingResult, ProviderRecord, ProviderTimeout,
)

FAULT_MODES = ("unavailable_on_execute", "timeout_before_commit", "timeout_after_commit",
               "verify_mismatch", "price_change")


async def set_fault(provider_key: str, mode: str, count: int = 1) -> None:
    if mode not in FAULT_MODES:
        raise ValueError(f"unknown fault mode {mode}")
    async with tx() as c:
        await execute(c, """INSERT INTO mock_providers.faults (provider_key, mode, remaining)
                            VALUES (%(p)s, %(m)s, %(n)s)
                            ON CONFLICT (provider_key, mode) DO UPDATE SET remaining = EXCLUDED.remaining""",
                      {"p": provider_key, "m": mode, "n": count})


async def clear_faults() -> None:
    async with tx() as c:
        await execute(c, "DELETE FROM mock_providers.faults")


async def list_faults() -> list[dict]:
    async with tx() as c:
        return await all_rows(c, """SELECT provider_key, mode, remaining FROM mock_providers.faults
                                    WHERE remaining > 0 AND mode = ANY(%(m)s)""", {"m": list(FAULT_MODES)})


class MockProviderBase(ProviderAdapter):
    is_mock = True
    ref_prefix = "GEN"
    initial_status = "BOOKED"
    unavailable_code = "PROVIDER_REJECTED"

    def capabilities(self) -> AdapterCapabilities:
        return AdapterCapabilities(
            supported={"SEARCH", "GET_AVAILABILITY", "GET_QUOTE", "CREATE_BOOKING", "GET_BOOKING",
                       "UPDATE_BOOKING", "RESCHEDULE_BOOKING", "CANCEL_BOOKING", "LOOKUP_BY_CLIENT_REFERENCE"},
            idempotency_key_supported=True,
            lookup_by_client_reference=True,
        )

    async def take_fault(self, mode: str) -> bool:
        async with tx() as c:
            row = await one(c, """UPDATE mock_providers.faults SET remaining = remaining - 1
                                  WHERE provider_key=%(p)s AND mode=%(m)s AND remaining > 0 RETURNING remaining""",
                            {"p": self.provider_key, "m": mode})
        return row is not None

    async def has_flag(self, mode: str) -> bool:
        async with tx() as c:
            row = await one(c, """SELECT 1 AS x FROM mock_providers.faults
                                  WHERE provider_key=%(p)s AND mode=%(m)s AND remaining > 0""",
                            {"p": self.provider_key, "m": mode})
        return row is not None

    async def set_flag(self, mode: str) -> None:
        """Persistent internal state (e.g. a price rise that stays), cleared with the faults."""
        async with tx() as c:
            await execute(c, """INSERT INTO mock_providers.faults (provider_key, mode, remaining)
                                VALUES (%(p)s, %(m)s, 1000000)
                                ON CONFLICT (provider_key, mode) DO UPDATE SET remaining = 1000000""",
                          {"p": self.provider_key, "m": mode})

    # --- hooks for subclasses -------------------------------------------------
    async def check_create(self, details: dict[str, Any]) -> str | None:
        """Return a rejection code, or None if the booking can be accepted."""
        return None

    async def check_change(self, record: ProviderRecord, operation: str, new_details: dict[str, Any]) -> str | None:
        return None

    def tamper(self, details: dict[str, Any]) -> dict[str, Any]:
        return {**details, "_tampered": True}

    # --- contract ---------------------------------------------------------------
    async def _by_idem(self, idem: str) -> dict | None:
        async with tx() as c:
            return await one(c, "SELECT * FROM mock_providers.records WHERE provider_key=%(p)s AND idempotency_key=%(k)s",
                             {"p": self.provider_key, "k": idem})

    async def create_booking(self, details: dict[str, Any], idempotency_key: str, client_reference: str) -> ProviderBookingResult:
        existing = await self._by_idem(idempotency_key)
        if existing:  # provider-side idempotency: same key returns the same booking
            return ProviderBookingResult(outcome="ACCEPTED", provider_reference=existing["provider_reference"])
        if await self.take_fault("unavailable_on_execute"):
            return ProviderBookingResult(outcome="REJECTED", rejection_code=self.unavailable_code)
        if await self.take_fault("timeout_before_commit"):
            raise ProviderTimeout("mock: timeout before commit")
        rejection = await self.check_create(details)
        if rejection:
            return ProviderBookingResult(outcome="REJECTED", rejection_code=rejection)
        stored = self.tamper(details) if await self.take_fault("verify_mismatch") else dict(details)
        async with tx() as c:
            seq = await one(c, "SELECT nextval('mock_providers.ref_seq') AS n")
            ref = f"MOCK-{self.ref_prefix}-{seq['n']:06d}"
            row = await one(c, """INSERT INTO mock_providers.records
                                  (provider_reference, provider_key, client_reference, idempotency_key, status, details)
                                  VALUES (%(r)s, %(p)s, %(c)s, %(k)s, %(s)s, %(d)s)
                                  ON CONFLICT (provider_key, idempotency_key) DO NOTHING
                                  RETURNING provider_reference""",
                            {"r": ref, "p": self.provider_key, "c": client_reference, "k": idempotency_key,
                             "s": self.initial_status, "d": jb(stored)})
        if row is None:  # a concurrent call with the same key won
            existing = await self._by_idem(idempotency_key)
            return ProviderBookingResult(outcome="ACCEPTED", provider_reference=existing["provider_reference"])
        if await self.take_fault("timeout_after_commit"):
            raise ProviderTimeout("mock: response lost after commit")
        return ProviderBookingResult(outcome="ACCEPTED", provider_reference=ref)

    @staticmethod
    def _record(row: dict) -> ProviderRecord:
        return ProviderRecord(provider_reference=row["provider_reference"], client_reference=row["client_reference"],
                              status=row["status"], details=row["details"])

    async def get_booking(self, provider_reference: str) -> ProviderRecord | None:
        async with tx() as c:
            row = await one(c, "SELECT * FROM mock_providers.records WHERE provider_key=%(p)s AND provider_reference=%(r)s",
                            {"p": self.provider_key, "r": provider_reference})
        return self._record(row) if row else None

    async def find_by_client_reference(self, client_reference: str) -> ProviderRecord | None:
        async with tx() as c:
            row = await one(c, "SELECT * FROM mock_providers.records WHERE provider_key=%(p)s AND client_reference=%(c)s",
                            {"p": self.provider_key, "c": client_reference})
        return self._record(row) if row else None

    async def change_applied(self, provider_reference: str, idempotency_key: str) -> bool:
        async with tx() as c:
            row = await one(c, """SELECT 1 AS x FROM mock_providers.applied_changes
                                  WHERE provider_key=%(p)s AND idempotency_key=%(k)s""",
                            {"p": self.provider_key, "k": idempotency_key})
        return row is not None

    async def change_booking(self, provider_reference: str, operation: Literal["UPDATE", "RESCHEDULE", "CANCEL"],
                             new_details: dict[str, Any], idempotency_key: str) -> ProviderBookingResult:
        if await self.change_applied(provider_reference, idempotency_key):
            return ProviderBookingResult(outcome="ACCEPTED", provider_reference=provider_reference)
        record = await self.get_booking(provider_reference)
        if record is None:
            return ProviderBookingResult(outcome="REJECTED", rejection_code="NOT_FOUND")
        if await self.take_fault("unavailable_on_execute"):
            return ProviderBookingResult(outcome="REJECTED", rejection_code=self.unavailable_code)
        if await self.take_fault("timeout_before_commit"):
            raise ProviderTimeout("mock: timeout before commit")
        rejection = await self.check_change(record, operation, new_details)
        if rejection:
            return ProviderBookingResult(outcome="REJECTED", rejection_code=rejection)
        async with tx() as c:
            if operation == "CANCEL":
                await execute(c, """UPDATE mock_providers.records SET status='CANCELLED', updated_at=now()
                                    WHERE provider_key=%(p)s AND provider_reference=%(r)s""",
                              {"p": self.provider_key, "r": provider_reference})
            else:
                await execute(c, """UPDATE mock_providers.records SET details=%(d)s, updated_at=now()
                                    WHERE provider_key=%(p)s AND provider_reference=%(r)s""",
                              {"p": self.provider_key, "r": provider_reference, "d": jb(new_details)})
            await execute(c, """INSERT INTO mock_providers.applied_changes (provider_key, idempotency_key, provider_reference)
                                VALUES (%(p)s, %(k)s, %(r)s) ON CONFLICT DO NOTHING""",
                          {"p": self.provider_key, "k": idempotency_key, "r": provider_reference})
        if await self.take_fault("timeout_after_commit"):
            raise ProviderTimeout("mock: response lost after commit")
        return ProviderBookingResult(outcome="ACCEPTED", provider_reference=provider_reference)
