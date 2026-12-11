"""Shared Booking Engine.

Every domain goes through here for: lifecycle, confirmation, execution gate, idempotent provider calls,
payment authorization, verification, reconciliation and recovery. Domains never do these themselves.
"""
from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from app.booking import messages as M
from app.booking.confirmation import create_confirmation, default_payment_method, details_hash
from app.booking.lifecycle import lock_booking, transition, update_booking
from app.config import get_settings
from app.core.domain_registry import DomainRegistry
from app.core.timeutil import fmt_money
from app.db import all_rows, conn, jb, new_id, one, tx
from app.domains.common.contracts import Action, DomainModule, Option, ProposedDetails, RequestContext
from app.integrations.contracts import ProviderBookingResult, ProviderTimeout
from app.integrations.providers.mock.payments import payments
from app.integrations.registry import get_adapter
from app.observability.audit import tool_call
from app.observability.logging import get_logger

log = get_logger("booking.engine")

Messages = list[dict[str, Any]]


def _ctx_for(booking: dict) -> RequestContext:
    return RequestContext(tenant_id=str(booking["tenant_id"]), user_id=str(booking["user_id"]),
                          timezone=booking["timezone"] or "UTC", now_utc=datetime.now(timezone.utc))


def _options_payload(purpose: str, options: list[Option]) -> dict:
    return {"purpose": purpose, "items": [o.model_dump(mode="json") for o in options]}


class BookingEngine:
    def __init__(self, registry: DomainRegistry):
        self.registry = registry

    def module(self, domain_id: str) -> DomainModule:
        return self.registry.get(domain_id)

    # ------------------------------------------------------------------ lookup
    async def get_owned_booking(self, ctx: RequestContext, booking_id: Any) -> dict | None:
        async with conn() as c:
            return await one(c, "SELECT * FROM bookings WHERE id=%(id)s AND user_id=%(u)s AND tenant_id=%(t)s",
                             {"id": booking_id, "u": ctx.user_id, "t": ctx.tenant_id})

    async def find_target(self, ctx: RequestContext, domain: str | None, booking_id: Any = None,
                          reference: str | None = None) -> dict | None:
        async with conn() as c:
            if booking_id:
                return await self.get_owned_booking(ctx, booking_id)
            if reference:
                return await one(c, """SELECT * FROM bookings WHERE provider_reference=%(r)s AND user_id=%(u)s
                                       AND tenant_id=%(t)s""", {"r": reference, "u": ctx.user_id, "t": ctx.tenant_id})
            return await one(c, """SELECT * FROM bookings WHERE user_id=%(u)s AND tenant_id=%(t)s
                                   AND provider_reference IS NOT NULL AND status IN ('CONFIRMED','NEEDS_HUMAN_INTERVENTION')
                                   AND (%(d)s::text IS NULL OR domain_id=%(d)s)
                                   ORDER BY created_at DESC LIMIT 1""",
                             {"u": ctx.user_id, "t": ctx.tenant_id, "d": domain})

    # --------------------------------------------------------------- discovery
    async def discover(self, ctx: RequestContext, domain: str, inputs: dict[str, Any], conversation_id: str,
                       booking_id: str | None, group_id: str | None) -> tuple[dict, Messages]:
        module = self.module(domain)
        async with tx() as c:
            booking = None
            if booking_id:
                booking = await one(c, "SELECT * FROM bookings WHERE id=%(id)s FOR UPDATE", {"id": booking_id})
                if booking and booking["status"] not in ("COLLECTING_REQUIREMENTS", "OPTIONS_PRESENTED"):
                    booking = None
            if booking is None:
                booking = await one(c, """INSERT INTO bookings (id, tenant_id, user_id, conversation_id, booking_group_id,
                                                                domain_id, status, payment_status, inputs, timezone)
                                          VALUES (%(id)s, %(t)s, %(u)s, %(c)s, %(g)s, %(d)s, 'DRAFT', %(ps)s, %(in)s, %(tz)s)
                                          RETURNING *""",
                                    {"id": new_id(), "t": ctx.tenant_id, "u": ctx.user_id, "c": conversation_id,
                                     "g": group_id, "d": domain, "in": jb(inputs), "tz": ctx.timezone,
                                     "ps": "PENDING_AUTHORIZATION" if module.descriptor.payment_policy != "NONE" else "NOT_REQUIRED"})
            booking = await transition(c, booking["id"], "SEARCHING", reason="SEARCH_STARTED", updates={"inputs": inputs})

        options = await module.search(inputs, ctx)
        intro = "Here is what I found. Choose one to see the full summary. Nothing is booked yet."
        if not options:
            options = await module.alternatives(inputs, ctx)
            intro = ("Your exact request is not available. These are the closest alternatives. "
                     "Choose one to see the full summary, or tell me what to change.")
        async with tx() as c:
            if not options:
                booking = await transition(c, booking["id"], "COLLECTING_REQUIREMENTS", reason="NO_AVAILABILITY")
                return booking, [M.text("I could not find anything available for that request, even close "
                                        "alternatives. Try another date, quantity or city.")]
            booking = await transition(c, booking["id"], "AVAILABILITY_CHECKED", reason="AVAILABILITY_FOUND",
                                       data={"options": len(options)})
            booking = await transition(c, booking["id"], "OPTIONS_PRESENTED", reason="OPTIONS_PRESENTED",
                                       updates={"options": _options_payload("CREATE", options),
                                                "options_set_id": new_id()})
        return booking, [M.options_msg(booking, options, intro)]

    # --------------------------------------------------------------- selection
    async def select_option(self, ctx: RequestContext, booking_id: str, option_set_id: str, option_id: str) -> Messages:
        booking = await self.get_owned_booking(ctx, booking_id)
        if booking is None:
            return [M.text("I could not find that booking.")]
        opts = booking["options"] or {}
        if str(booking["options_set_id"]) != option_set_id:
            return [M.text("Those options are no longer current. Please use the latest list.")]
        raw = next((o for o in opts.get("items", []) if o["option_id"] == option_id), None)
        if raw is None:
            return [M.text("That option is not in the current list.")]
        option = Option.model_validate(raw)
        module = self.module(booking["domain_id"])
        purpose = opts.get("purpose", "CREATE")

        if purpose == "CREATE":
            if booking["status"] != "OPTIONS_PRESENTED":
                return [M.text("This booking is no longer choosing options.")]
            proposed = await module.propose(option, booking["inputs"], ctx)
            async with tx() as c:
                b = await lock_booking(c, booking_id)
                if b["status"] != "OPTIONS_PRESENTED" or str(b["options_set_id"]) != option_set_id:
                    return [M.text("Those options changed while you were choosing. Please use the latest list.")]
                b = await update_booking(c, booking_id, {
                    "provider_key": proposed.provider_key, "details": proposed.details, "title": proposed.title,
                    "total_amount_minor": proposed.total_minor, "currency": proposed.currency,
                    "scheduled_start_utc": proposed.scheduled_start_utc, "version": b["version"] + 1,
                    "details_hash": details_hash(module, "CREATE", proposed),
                }, reason="OPTION_SELECTED", actor_type="user", actor_id=ctx.user_id)
                conf = await create_confirmation(c, b, module, "CREATE", proposed)
                await transition(c, booking_id, "AWAITING_USER_CONFIRMATION", reason="CONFIRMATION_REQUESTED")
            return [M.confirmation_msg(conf, "Please check every detail. Nothing is booked or charged until you press Confirm.")]

        # A change of an existing booking (e.g. reschedule) that offered options.
        if booking["status"] != "CONFIRMED":
            return [M.text("Only confirmed bookings can be changed.")]
        proposed = await module.propose_from_option(booking, option, ctx)
        async with tx() as c:
            b = await lock_booking(c, booking_id)
            conf = await create_confirmation(c, b, module, purpose, proposed)
        return [M.confirmation_msg(conf, "Please confirm the change. Nothing changes until you press Confirm.")]

    async def reject_confirmation(self, ctx: RequestContext, confirmation_id: str) -> Messages:
        async with tx() as c:
            conf = await one(c, "SELECT * FROM booking_confirmations WHERE id=%(id)s", {"id": confirmation_id})
            if conf is None:
                return [M.text("Confirmation not found.")]
            b = await lock_booking(c, conf["booking_id"])
            if str(b["user_id"]) != ctx.user_id:
                return [M.text("Confirmation not found.")]
            if conf["operation_type"] == "CREATE" and b["status"] == "AWAITING_USER_CONFIRMATION":
                await transition(c, b["id"], "OPTIONS_PRESENTED", reason="USER_REJECTED_SUMMARY",
                                 actor_type="user", actor_id=ctx.user_id)
                return [M.text("No problem, nothing was booked. You can pick another option above, "
                               "or tell me what to change.")]
        return [M.text("OK, I left the booking unchanged.")]

    # ----------------------------------------------------------------- manage
    async def manage(self, ctx: RequestContext, action: Action, booking: dict, raw_fields: dict[str, str]) -> tuple[str | None, Messages]:
        """Returns (field still needed or None, messages)."""
        module = self.module(booking["domain_id"])
        if action not in module.descriptor.supported_actions:
            return None, [M.text(f"{module.descriptor.display_name}: that change is not supported.")]
        plan = await module.plan_manage(action, booking, raw_fields, ctx)
        if plan.kind in ("READ", "REFUSE"):
            return None, [M.text(plan.message)]
        if plan.kind == "ASK":
            return plan.missing_field, [M.text(plan.message)]
        if plan.kind == "OPTIONS":
            async with tx() as c:
                b = await update_booking(c, booking["id"], {"options": _options_payload(plan.operation, plan.options),
                                                            "options_set_id": new_id()},
                                         event_type="OPTIONS_PRESENTED", reason=f"{plan.operation}_OPTIONS")
            return None, [M.options_msg(b, plan.options, plan.message, purpose=plan.operation)]
        async with tx() as c:  # CONFIRM
            b = await lock_booking(c, booking["id"])
            conf = await create_confirmation(c, b, module, plan.operation, plan.proposed)
        return None, [M.confirmation_msg(conf, plan.message + " Nothing changes until you press Confirm.")]

    # -------------------------------------------------------------- execution
    async def execute(self, ctx: RequestContext, confirmation_id: str) -> Messages:
        """Authorize gate -> revalidate -> payment authorization -> idempotent provider call -> verify."""
        now = datetime.now(timezone.utc)
        async with tx() as c:
            conf = await one(c, "SELECT * FROM booking_confirmations WHERE id=%(id)s FOR UPDATE", {"id": confirmation_id})
            if conf is None:
                return [M.text("Confirmation not found.")]
            booking = await lock_booking(c, conf["booking_id"])
            if str(booking["user_id"]) != ctx.user_id:
                return [M.text("Confirmation not found.")]
            module = self.module(booking["domain_id"])
            existing = await one(c, "SELECT * FROM booking_operations WHERE confirmation_id=%(id)s", {"id": confirmation_id})
            if existing is not None:
                op = existing  # resumed after a crash or a duplicate job: never call the provider twice
            else:
                problem = self._gate(conf, booking, module, now)
                if problem:
                    if problem == "EXPIRED":
                        await c.execute("UPDATE booking_confirmations SET status='EXPIRED' WHERE id=%(id)s", {"id": conf["id"]})
                        if conf["operation_type"] == "CREATE" and booking["status"] == "AWAITING_USER_CONFIRMATION":
                            await transition(c, booking["id"], "OPTIONS_PRESENTED", reason="CONFIRMATION_EXPIRED")
                        return [M.text("That confirmation expired, so nothing was booked. Please choose again.")]
                    log.warning("execution gate refused", extra={"ctx": {"reason": problem, "booking": booking["id"]}})
                    return [M.text("I could not run this booking: the approved details no longer match. "
                                   "Please review the latest summary.")]
                await c.execute("UPDATE booking_confirmations SET status='CONSUMED', consumed_at=now() WHERE id=%(id)s",
                                {"id": conf["id"]})
                op = await one(c, """INSERT INTO booking_operations (id, tenant_id, booking_id, confirmation_id,
                                        operation_type, booking_version, idempotency_key, status, proposed_details)
                                     VALUES (%(id)s, %(t)s, %(b)s, %(cf)s, %(op)s, %(v)s, %(k)s, 'PENDING', %(pd)s)
                                     RETURNING *""",
                                 {"id": new_id(), "t": booking["tenant_id"], "b": booking["id"], "cf": conf["id"],
                                  "op": conf["operation_type"], "v": booking["version"],
                                  "k": f"{booking['id']}:{conf['operation_type']}:{booking['version']}",
                                  "pd": jb(conf["proposed_details"])})
                if conf["operation_type"] == "CREATE":
                    booking = await transition(c, booking["id"], "READY_TO_EXECUTE", reason="APPROVAL_VERIFIED",
                                               actor_type="user", actor_id=ctx.user_id)
        if existing is not None:
            return await self._resume(ctx, op)
        return await self._run_operation(ctx, op, conf, module)

    @staticmethod
    def _gate(conf: dict, booking: dict, module: DomainModule, now: datetime) -> str | None:
        if conf["status"] != "APPROVED":
            return "NOT_APPROVED"
        if conf["expires_at"] <= now:
            return "EXPIRED"
        if conf["booking_version"] != booking["version"]:
            return "VERSION_CHANGED"
        if str(conf["approved_by_user_id"]) != str(booking["user_id"]):
            return "WRONG_APPROVER"
        proposed = ProposedDetails.model_validate(conf["proposed_details"])
        if details_hash(module, conf["operation_type"], proposed) != conf["details_hash"]:
            return "HASH_MISMATCH"
        if conf["operation_type"] == "CREATE":
            if booking["status"] != "AWAITING_USER_CONFIRMATION" or booking["details_hash"] != conf["details_hash"]:
                return "BOOKING_CHANGED"
        elif booking["status"] != "CONFIRMED":
            return "NOT_CONFIRMED"
        return None

    async def _run_operation(self, ctx: RequestContext, op: dict, conf: dict, module: DomainModule) -> Messages:
        proposed = ProposedDetails.model_validate(conf["proposed_details"])
        booking_id = op["booking_id"]

        if op["operation_type"] == "CREATE":
            rv = await module.revalidate(proposed, ctx)
            if rv.status == "UNAVAILABLE":
                async with tx() as c:
                    b = await lock_booking(c, booking_id)
                    inputs = b["inputs"]
                await self._set_op(op["id"], "FAILED", error_code="UNAVAILABLE_ON_REVALIDATION")
                alts = await module.alternatives(inputs, ctx)
                async with tx() as c:
                    b = await transition(c, booking_id, "OPTIONS_PRESENTED", reason="UNAVAILABLE_ON_REVALIDATION",
                                         updates={"options": _options_payload("CREATE", alts), "options_set_id": new_id()})
                if not alts:
                    return [M.text("Sorry, that choice was just taken and nothing similar is available. Nothing was booked or charged.")]
                return [M.options_msg(b, alts, "Sorry, that choice was just taken by someone else. Nothing was booked "
                                               "or charged. Here are the closest alternatives:")]
            if rv.status == "PRICE_CHANGED":
                await self._set_op(op["id"], "FAILED", error_code="PRICE_CHANGED")
                newp = rv.new_details
                async with tx() as c:
                    b = await lock_booking(c, booking_id)
                    b = await update_booking(c, booking_id, {
                        "details": newp.details, "total_amount_minor": newp.total_minor, "currency": newp.currency,
                        "version": b["version"] + 1, "details_hash": details_hash(module, "CREATE", newp),
                    }, reason="PRICE_CHANGED")
                    await transition(c, booking_id, "AWAITING_USER_CONFIRMATION", reason="PRICE_CHANGED")
                    new_conf = await create_confirmation(c, b, module, "CREATE", newp)
                return [M.confirmation_msg(new_conf, (
                    f"The provider changed the price from {fmt_money(proposed.total_minor, proposed.currency)} to "
                    f"{fmt_money(newp.total_minor, newp.currency)}. Nothing was booked or charged. "
                    "Please confirm the new price if you still want it."))]

            if module.descriptor.payment_policy == "AUTHORIZE_THEN_CAPTURE":
                failure = await self._authorize_payment(op, conf, proposed)
                if failure:
                    return failure

        async with tx() as c:
            await c.execute("UPDATE booking_operations SET status='IN_PROGRESS', attempt=attempt+1, updated_at=now() WHERE id=%(id)s",
                            {"id": op["id"]})
            if op["operation_type"] == "CREATE":
                await transition(c, booking_id, "EXECUTING", reason="PROVIDER_CALL_STARTED")
        return await self._call_provider(op, proposed)

    async def _call_provider(self, op: dict, proposed: ProposedDetails) -> Messages:
        adapter = get_adapter(proposed.provider_key)
        timeout = get_settings().provider_call_timeout_seconds
        try:
            async with tool_call(f"{adapter.domain}.{op['operation_type'].lower()}", adapter.provider_key, True,
                                 op["tenant_id"], op["booking_id"], op["id"]):
                if op["operation_type"] == "CREATE":
                    result = await asyncio.wait_for(
                        adapter.create_booking(proposed.details, op["idempotency_key"], str(op["id"])), timeout)
                else:
                    booking = await self._booking(op["booking_id"])
                    result = await asyncio.wait_for(
                        adapter.change_booking(booking["provider_reference"], op["operation_type"], proposed.details,
                                               op["idempotency_key"]), timeout)
        except (ProviderTimeout, asyncio.TimeoutError):
            return await self._mark_unknown(op, "TIMEOUT_AMBIGUOUS")
        return await self._handle_result(op, result)

    async def _handle_result(self, op: dict, result: ProviderBookingResult) -> Messages:
        booking_id = op["booking_id"]
        if result.outcome == "ACCEPTED":
            async with tx() as c:
                await c.execute("""UPDATE booking_operations SET status='SUCCEEDED', provider_reference=%(r)s, updated_at=now()
                                   WHERE id=%(id)s""", {"r": result.provider_reference, "id": op["id"]})
                if op["operation_type"] == "CREATE":
                    b = await lock_booking(c, booking_id)
                    if b["status"] != "VERIFYING":
                        await transition(c, booking_id, "VERIFYING", reason="PROVIDER_ACCEPTED")
            return await self.verify(op["id"])
        if result.outcome == "PENDING":
            async with tx() as c:
                if op["operation_type"] == "CREATE":
                    await transition(c, booking_id, "PENDING_PROVIDER_CONFIRMATION", reason="PROVIDER_PENDING")
            return await self._mark_unknown(op, "PROVIDER_PENDING", already_transitioned=True)

        # REJECTED: a definite answer. Nothing was booked.
        await self._set_op(op["id"], "FAILED", error_code=result.rejection_code)
        booking = await self._booking(booking_id)
        ctx = _ctx_for(booking)
        if op["operation_type"] != "CREATE":
            return [M.status_msg(booking, f"The provider could not make this change ({result.rejection_code}). "
                                          "Your booking is unchanged.")]
        async with tx() as c:
            booking = await transition(c, booking_id, "FAILED", reason=result.rejection_code or "PROVIDER_REJECTED")
        await self._void_payment(booking, op)
        booking = await self._booking(booking_id)
        msgs: Messages = [M.status_msg(booking, f"The provider could not accept this booking ({result.rejection_code}). "
                                                "Nothing was charged; the payment hold was released.")]
        module = self.module(booking["domain_id"])
        alts = await module.alternatives(booking["inputs"], ctx)
        if alts:  # Recovery: a NEW booking attempt linked to the failed one.
            async with tx() as c:
                nb = await one(c, """INSERT INTO bookings (id, tenant_id, user_id, conversation_id, booking_group_id,
                                       previous_booking_id, domain_id, status, payment_status, inputs, timezone)
                                     VALUES (%(id)s, %(t)s, %(u)s, %(c)s, %(g)s, %(p)s, %(d)s, 'DRAFT', %(ps)s, %(in)s, %(tz)s)
                                     RETURNING *""",
                                 {"id": new_id(), "t": booking["tenant_id"], "u": booking["user_id"],
                                  "c": booking["conversation_id"], "g": booking["booking_group_id"], "p": booking["id"],
                                  "d": booking["domain_id"], "ps": "PENDING_AUTHORIZATION" if module.descriptor.payment_policy != "NONE" else "NOT_REQUIRED",
                                  "in": jb(booking["inputs"]), "tz": booking["timezone"]})
                for status, reason in (("SEARCHING", "RECOVERY_SEARCH"), ("AVAILABILITY_CHECKED", "AVAILABILITY_FOUND")):
                    nb = await transition(c, nb["id"], status, reason=reason)
                nb = await transition(c, nb["id"], "OPTIONS_PRESENTED", reason="RECOVERY_OPTIONS",
                                      updates={"options": _options_payload("CREATE", alts), "options_set_id": new_id()})
            msgs.append(M.options_msg(nb, alts, "Here are alternatives you can choose instead:"))
        return msgs

    async def _mark_unknown(self, op: dict, reason: str, already_transitioned: bool = False) -> Messages:
        """Ambiguous result: never retry blindly. Schedule reconciliation."""
        s = get_settings()
        async with tx() as c:
            await c.execute("UPDATE booking_operations SET status='UNKNOWN', error_code=%(e)s, updated_at=now() WHERE id=%(id)s",
                            {"e": reason, "id": op["id"]})
            if op["operation_type"] == "CREATE" and not already_transitioned:
                await transition(c, op["booking_id"], "UNKNOWN", reason=reason)
            await c.execute("""INSERT INTO reconciliation_jobs (id, tenant_id, booking_id, operation_id, reason, status)
                               VALUES (%(id)s, %(t)s, %(b)s, %(o)s, %(r)s, 'OPEN') ON CONFLICT (operation_id) DO NOTHING""",
                            {"id": new_id(), "t": op["tenant_id"], "b": op["booking_id"], "o": op["id"], "r": reason})
            await self._enqueue_reconcile(c, op, attempt=1, delay=s.reconcile_first_delay_seconds)
        booking = await self._booking(op["booking_id"])
        return [M.status_msg(booking, "The provider did not answer clearly. I am checking with them whether it went "
                                      "through. I will NOT book twice. You will see the result here shortly.")]

    @staticmethod
    async def _enqueue_reconcile(c, op: dict, attempt: int, delay: int) -> None:
        await c.execute("""INSERT INTO outbox_jobs (id, tenant_id, job_type, dedup_key, payload, run_after)
                           VALUES (%(id)s, %(t)s, 'RECONCILE_OPERATION', %(k)s, %(p)s, now() + make_interval(secs => %(d)s))
                           ON CONFLICT (dedup_key) DO NOTHING""",
                        {"id": new_id(), "t": op["tenant_id"], "k": f"reconcile:{op['id']}:{attempt}",
                         "p": jb({"operation_id": str(op["id"]), "attempt": attempt}), "d": delay})

    # ------------------------------------------------------------ verification
    async def verify(self, op_id: Any) -> Messages:
        """Booking is CONFIRMED only when the provider's own record matches the approved details."""
        async with conn() as c:
            op = await one(c, "SELECT * FROM booking_operations WHERE id=%(id)s", {"id": op_id})
        booking = await self._booking(op["booking_id"])
        module = self.module(booking["domain_id"])
        adapter = get_adapter(op["proposed_details"]["provider_key"])
        async with tool_call(f"{adapter.domain}.verify", adapter.provider_key, False, op["tenant_id"], booking["id"], op["id"]):
            record = await adapter.get_booking(op["provider_reference"])
        proposed = ProposedDetails.model_validate(op["proposed_details"])

        if op["operation_type"] == "CREATE":
            ok = (record is not None and record.status != "CANCELLED"
                  and module.matches_provider_record(booking["details"], record.details))
            if ok:
                async with tx() as c:
                    booking = await transition(c, booking["id"], "CONFIRMED", reason="PROVIDER_RECORD_VERIFIED",
                                               updates={"provider_reference": op["provider_reference"],
                                                        "verified_at": datetime.now(timezone.utc)})
                await self._capture_payment(booking, op)
                booking = await self._booking(booking["id"])
                return [M.status_msg(booking, f"Confirmed and verified with the provider. Reference: "
                                              f"{booking['provider_reference']}.")]
            async with tx() as c:
                await transition(c, booking["id"], "NEEDS_RECONCILIATION", reason="VERIFICATION_MISMATCH",
                                 updates={"provider_reference": op["provider_reference"]})
                booking = await transition(c, booking["id"], "NEEDS_HUMAN_INTERVENTION", reason="VERIFICATION_MISMATCH")
            return [M.status_msg(booking, "The provider's record does not match what you approved, so I did NOT mark "
                                          "this as confirmed and did not charge you. Our team will review it.")]

        if op["operation_type"] == "CANCEL":
            if record is not None and record.status == "CANCELLED":
                async with tx() as c:
                    booking = await transition(c, booking["id"], "CANCELLED", reason="CANCELLATION_VERIFIED")
                await self._refund_payment(booking, op)
                booking = await self._booking(booking["id"])
                refund = " A full refund was issued to your payment method." if booking["payment_status"] == "REFUNDED" else ""
                return [M.status_msg(booking, f"Cancelled and verified with the provider.{refund}")]
        elif record is not None and module.matches_provider_record(proposed.details, record.details):
            async with tx() as c:
                b = await lock_booking(c, booking["id"])
                booking = await update_booking(c, booking["id"], {
                    "details": proposed.details, "version": b["version"] + 1,
                    "details_hash": details_hash(module, "CREATE", proposed.model_copy(
                        update={"total_minor": b["total_amount_minor"], "currency": b["currency"]})),
                    "scheduled_start_utc": proposed.scheduled_start_utc or b["scheduled_start_utc"],
                    "title": proposed.title.replace("Reschedule: ", "").replace("Change address: ", "") or b["title"],
                    "options": None,
                }, reason=f"{op['operation_type']}_VERIFIED")
            return [M.status_msg(booking, "The change is done and verified with the provider.")]
        async with tx() as c:
            booking = await transition(c, booking["id"], "NEEDS_HUMAN_INTERVENTION", reason="CHANGE_VERIFICATION_MISMATCH")
        return [M.status_msg(booking, "The provider's record does not match the change you approved. Our team will review it.")]

    # ---------------------------------------------------------- reconciliation
    async def reconcile(self, op_id: Any, attempt: int) -> tuple[dict, Messages]:
        """Find out what really happened after an ambiguous result. Retries only when provably safe."""
        s = get_settings()
        async with conn() as c:
            op = await one(c, "SELECT * FROM booking_operations WHERE id=%(id)s", {"id": op_id})
        booking = await self._booking(op["booking_id"])
        if op["status"] not in ("UNKNOWN", "NEEDS_RECONCILIATION"):
            return booking, []
        async with tx() as c:
            await c.execute("UPDATE reconciliation_jobs SET attempts=attempts+1, updated_at=now() WHERE operation_id=%(o)s",
                            {"o": op_id})
        adapter = get_adapter(op["proposed_details"]["provider_key"])
        caps = adapter.capabilities()
        proposed = ProposedDetails.model_validate(op["proposed_details"])

        # 1) Did the original request take effect?
        if op["operation_type"] == "CREATE":
            async with tool_call(f"{adapter.domain}.find_by_client_reference", adapter.provider_key, False,
                                 op["tenant_id"], booking["id"], op["id"]):
                record = await adapter.find_by_client_reference(str(op["id"]))
            found_ref = record.provider_reference if record else None
        else:
            applied = await adapter.change_applied(booking["provider_reference"], op["idempotency_key"])
            found_ref = booking["provider_reference"] if applied else None

        if found_ref:
            await self._resolve_recon(op_id, {"found": True, "provider_reference": found_ref})
            return booking, await self._handle_result(op, ProviderBookingResult(outcome="ACCEPTED", provider_reference=found_ref))

        # 2) Not found. Retry ONLY with the same idempotency key, and only if the provider supports it.
        if caps.idempotency_key_supported and attempt <= s.reconcile_max_attempts:
            try:
                if op["operation_type"] == "CREATE":
                    result = await asyncio.wait_for(adapter.create_booking(proposed.details, op["idempotency_key"],
                                                                           str(op["id"])), s.provider_call_timeout_seconds)
                else:
                    result = await asyncio.wait_for(adapter.change_booking(
                        booking["provider_reference"], op["operation_type"], proposed.details, op["idempotency_key"]),
                        s.provider_call_timeout_seconds)
            except (ProviderTimeout, asyncio.TimeoutError):
                result = None
            if result is not None:
                await self._resolve_recon(op_id, {"found": False, "retried_with_same_key": True, "outcome": result.outcome})
                if result.outcome == "REJECTED" and op["operation_type"] == "CREATE":
                    async with tx() as c:
                        await transition(c, booking["id"], "NEEDS_RECONCILIATION", reason="RECONCILE_REJECTED")
                        await transition(c, booking["id"], "FAILED", reason=result.rejection_code or "PROVIDER_REJECTED")
                    await self._set_op(op_id, "FAILED", error_code=result.rejection_code)
                    await self._void_payment(await self._booking(booking["id"]), op)
                    booking = await self._booking(booking["id"])
                    return booking, [M.status_msg(booking, "The provider could not accept the booking. Nothing was "
                                                           "charged; the payment hold was released.")]
                return booking, await self._handle_result(op, result)
            if attempt < s.reconcile_max_attempts:
                async with tx() as c:
                    await self._enqueue_reconcile(c, op, attempt + 1, delay=min(60, 5 * 2 ** attempt))
                return booking, []

        # 3) Still unclear: a human must look. Never guess.
        async with tx() as c:
            await c.execute("UPDATE booking_operations SET status='NEEDS_RECONCILIATION', updated_at=now() WHERE id=%(id)s",
                            {"id": op_id})
            await c.execute("UPDATE reconciliation_jobs SET status='ESCALATED', updated_at=now() WHERE operation_id=%(o)s",
                            {"o": op_id})
            b = await lock_booking(c, booking["id"])
            if b["status"] == "UNKNOWN" or b["status"] == "PENDING_PROVIDER_CONFIRMATION":
                await transition(c, b["id"], "NEEDS_RECONCILIATION", reason="RECONCILIATION_EXHAUSTED")
            b = await lock_booking(c, booking["id"])
            if b["status"] in ("NEEDS_RECONCILIATION", "CONFIRMED"):
                await transition(c, b["id"], "NEEDS_HUMAN_INTERVENTION", reason="RECONCILIATION_EXHAUSTED")
        booking = await self._booking(booking["id"])
        return booking, [M.status_msg(booking, "I still cannot confirm the result with the provider. To be safe I "
                                               "stopped and passed this to our team. You will not be booked twice.")]

    async def _resolve_recon(self, op_id: Any, resolution: dict) -> None:
        async with tx() as c:
            await c.execute("""UPDATE reconciliation_jobs SET status='RESOLVED', resolution=%(r)s, updated_at=now()
                               WHERE operation_id=%(o)s""", {"r": jb(resolution), "o": op_id})

    # ---------------------------------------------------------------- payments
    async def _authorize_payment(self, op: dict, conf: dict, proposed: ProposedDetails) -> Messages | None:
        async with conn() as c:
            booking = await one(c, "SELECT * FROM bookings WHERE id=%(id)s", {"id": op["booking_id"]})
            pm = await default_payment_method(c, booking["user_id"])
            existing = await one(c, """SELECT * FROM payment_transactions WHERE booking_id=%(b)s AND type='AUTHORIZE'
                                       AND confirmation_id=%(cf)s AND status='SUCCEEDED'""",
                                 {"b": booking["id"], "cf": conf["id"]})
        if existing:
            return None
        if pm is None or proposed.total_minor is None:
            await self._set_op(op["id"], "FAILED", error_code="NO_PAYMENT_METHOD")
            return [M.text("No payment method is available, so nothing was booked.")]
        key = f"{booking['id']}:PAYMENT_AUTHORIZE:{booking['version']}"
        ref = await payments.authorize(pm["provider_token"], proposed.total_minor, proposed.currency, key)
        async with tx() as c:
            await c.execute("""INSERT INTO payment_transactions (id, tenant_id, booking_id, payment_method_id, confirmation_id,
                                   type, status, amount_minor, currency, provider_payment_ref, idempotency_key)
                               VALUES (%(id)s, %(t)s, %(b)s, %(pm)s, %(cf)s, 'AUTHORIZE', 'SUCCEEDED', %(a)s, %(cur)s, %(r)s, %(k)s)
                               ON CONFLICT (idempotency_key) DO NOTHING""",
                            {"id": new_id(), "t": booking["tenant_id"], "b": booking["id"], "pm": pm["id"], "cf": conf["id"],
                             "a": proposed.total_minor, "cur": proposed.currency, "r": ref, "k": key})
            await update_booking(c, booking["id"], {"payment_status": "AUTHORIZED"}, reason="PAYMENT_AUTHORIZED")
        return None

    async def _payment_tx(self, booking: dict, kind: str) -> dict | None:
        async with conn() as c:
            return await one(c, """SELECT * FROM payment_transactions WHERE booking_id=%(b)s AND type=%(k)s AND status='SUCCEEDED'
                                   ORDER BY created_at DESC LIMIT 1""", {"b": booking["id"], "k": kind})

    async def _record_payment(self, booking: dict, auth: dict, kind: str, ref: str, key: str, status: str) -> None:
        async with tx() as c:
            await c.execute("""INSERT INTO payment_transactions (id, tenant_id, booking_id, payment_method_id, confirmation_id,
                                   type, status, amount_minor, currency, provider_payment_ref, idempotency_key)
                               VALUES (%(id)s, %(t)s, %(b)s, %(pm)s, %(cf)s, %(ty)s, 'SUCCEEDED', %(a)s, %(cur)s, %(r)s, %(k)s)
                               ON CONFLICT (idempotency_key) DO NOTHING""",
                            {"id": new_id(), "t": booking["tenant_id"], "b": booking["id"], "pm": auth["payment_method_id"],
                             "cf": auth["confirmation_id"], "ty": kind, "a": auth["amount_minor"], "cur": auth["currency"],
                             "r": ref, "k": key})
            await update_booking(c, booking["id"], {"payment_status": status}, reason=f"PAYMENT_{kind}")

    async def _capture_payment(self, booking: dict, op: dict) -> None:
        auth = await self._payment_tx(booking, "AUTHORIZE")
        if auth is None or booking["payment_status"] != "AUTHORIZED":
            return
        key = f"{booking['id']}:PAYMENT_CAPTURE:{op['booking_version']}"
        ref = await payments.capture(auth["provider_payment_ref"], key)
        await self._record_payment(booking, auth, "CAPTURE", ref, key, "CAPTURED")

    async def _void_payment(self, booking: dict, op: dict) -> None:
        auth = await self._payment_tx(booking, "AUTHORIZE")
        if auth is None or booking["payment_status"] != "AUTHORIZED":
            return
        key = f"{booking['id']}:PAYMENT_VOID:{op['booking_version']}"
        ref = await payments.void(auth["provider_payment_ref"], key)
        await self._record_payment(booking, auth, "VOID", ref, key, "VOIDED")

    async def _refund_payment(self, booking: dict, op: dict) -> None:
        """Refund only because the user approved a cancellation card that stated the refund (policy)."""
        cap = await self._payment_tx(booking, "CAPTURE")
        if cap is None or booking["payment_status"] != "CAPTURED":
            return
        key = f"{booking['id']}:PAYMENT_REFUND:{op['id']}"
        ref = await payments.refund(cap["provider_payment_ref"], cap["amount_minor"], key)
        await self._record_payment(booking, cap, "REFUND", ref, key, "REFUNDED")

    # ----------------------------------------------------------------- helpers
    @staticmethod
    async def _booking(booking_id: Any) -> dict:
        async with conn() as c:
            return await one(c, "SELECT * FROM bookings WHERE id=%(id)s", {"id": booking_id})

    @staticmethod
    async def _set_op(op_id: Any, status: str, error_code: str | None = None) -> None:
        async with tx() as c:
            await c.execute("UPDATE booking_operations SET status=%(s)s, error_code=%(e)s, updated_at=now() WHERE id=%(id)s",
                            {"s": status, "e": error_code, "id": op_id})

    async def _resume(self, ctx: RequestContext, op: dict) -> Messages:
        """A duplicate or resumed execution: report the existing operation, never call the provider again."""
        booking = await self._booking(op["booking_id"])
        if op["status"] == "SUCCEEDED" and booking["status"] == "VERIFYING":
            return await self.verify(op["id"])
        if op["status"] in ("PENDING", "IN_PROGRESS"):
            # Crashed mid-call: the outcome is unknown, so reconcile instead of re-sending.
            if op["status"] == "IN_PROGRESS":
                return await self._mark_unknown(op, "RESUMED_AFTER_INTERRUPTION",
                                                already_transitioned=booking["status"] != "EXECUTING")
            module = self.module(booking["domain_id"])
            async with conn() as c:
                conf = await one(c, "SELECT * FROM booking_confirmations WHERE id=%(id)s", {"id": op["confirmation_id"]})
            return await self._run_operation(ctx, op, conf, module)
        return [M.status_msg(booking, "This confirmation was already processed.")]


async def list_user_bookings(tenant_id: str, user_id: str) -> list[dict]:
    async with conn() as c:
        return await all_rows(c, """SELECT id, domain_id, status, payment_status, title, provider_reference, provider_key,
                                           scheduled_start_utc, total_amount_minor, currency, created_at, updated_at,
                                           previous_booking_id
                                    FROM bookings WHERE tenant_id=%(t)s AND user_id=%(u)s
                                      AND status NOT IN ('DRAFT')
                                    ORDER BY created_at DESC LIMIT 50""", {"t": tenant_id, "u": user_id})


def new_uuid() -> str:
    return str(uuid.uuid4())
