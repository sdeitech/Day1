"""Florist domain rules. Uses the shared Booking Engine for everything transactional."""
from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from app.core.timeutil import (
    extract_date_text, extract_time_text, fmt_date, fmt_money, parse_time_pref, resolve_date, today_in,
)
from app.domains.common.contracts import (
    Action, DomainModule, ManagePlan, NormalizeResult, Option, ProposedDetails, RequestContext, RevalidateResult,
)
from app.domains.common.text import NAME_STOPWORDS, clean_name, find_city, parse_int
from app.domains.florist.schemas import COLORS, DESCRIPTOR, FLOWERS, MAX_DAYS_AHEAD, MAX_QTY, MIN_QTY
from app.integrations.providers.mock.florist import MockFloristAdapter
from app.observability.audit import tool_call

MATERIAL_KEYS = ("flower", "color", "quantity", "delivery_date", "delivery_window", "address", "city",
                 "recipient_name", "unit_price_minor")
CANCEL_TERMS = "Free cancellation and address changes until the day before delivery. Full refund on cancellation."


def _plural(flower: str, qty: int) -> str:
    if qty == 1:
        return flower
    return "lilies" if flower == "lily" else flower + "s"


class FloristDomain(DomainModule):
    descriptor = DESCRIPTOR

    def __init__(self, adapters: list[MockFloristAdapter]):
        self.adapters = {a.provider_key: a for a in adapters}

    @property
    def cities(self) -> list[str]:
        return sorted({c for a in self.adapters.values() for c in a.cities})

    # ------------------------------------------------------------------ inputs
    def normalize(self, action: Action, raw: dict[str, str], ctx: RequestContext) -> NormalizeResult:
        res = NormalizeResult()
        if action in (Action.CREATE_BOOKING, Action.SEARCH, Action.DISCOVER, Action.CHECK_AVAILABILITY):
            self._norm_create(raw, ctx, res)
        return res

    def _norm_create(self, raw: dict[str, str], ctx: RequestContext, res: NormalizeResult) -> None:
        if raw.get("flower"):
            word = raw["flower"].lower()
            flower = next((v for k, v in FLOWERS.items() if re.search(rf"\b{k}\b", word)), None)
            if flower:
                res.inputs["flower"] = flower
            else:
                res.errors["flower"] = "We can offer roses, tulips, lilies, orchids, sunflowers or carnations."
        else:
            res.missing.append("flower")

        if raw.get("color"):
            color = next((c for c in COLORS if c in raw["color"].lower()), None)
            if color:
                res.inputs["color"] = color

        if raw.get("quantity"):
            qty = parse_int(raw["quantity"])
            if qty is None or not (MIN_QTY <= qty <= MAX_QTY):
                res.errors["quantity"] = f"Quantity must be between {MIN_QTY} and {MAX_QTY} stems."
            else:
                res.inputs["quantity"] = qty
        else:
            res.missing.append("quantity")

        if raw.get("delivery_date"):
            rd = resolve_date(raw["delivery_date"], ctx.timezone, ctx.now_utc)
            if rd.error:
                res.errors["delivery_date"] = rd.error
            elif rd.ambiguous:
                res.errors["delivery_date"] = "Which date exactly: " + " or ".join(fmt_date(d) for d in rd.candidates) + "?"
            elif rd.value is None:
                res.errors["delivery_date"] = "I could not understand the date. Please give a date like 'tomorrow' or '15 Dec'."
            elif rd.value > today_in(ctx.timezone, ctx.now_utc) + timedelta(days=MAX_DAYS_AHEAD):
                res.errors["delivery_date"] = f"We can only take orders up to {MAX_DAYS_AHEAD} days ahead."
            else:
                res.inputs["delivery_date"] = rd.value.isoformat()
        else:
            res.missing.append("delivery_date")

        window = parse_time_pref(raw.get("delivery_time"))
        if window:
            res.inputs["delivery_window"] = window["label"]

        if raw.get("address"):
            address = raw["address"].strip()
            city = find_city(address, self.cities)
            if len(address) < 8:
                res.errors["address"] = "Please give the full delivery address, including the street and city."
            elif not city:
                res.errors["address"] = "Please include the city. We deliver in: " + ", ".join(self.cities) + "."
            else:
                res.inputs["address"] = address
                res.inputs["city"] = city
        else:
            res.missing.append("address")

        if raw.get("recipient_name"):
            name = clean_name(raw["recipient_name"])
            if name:
                res.inputs["recipient_name"] = name
            else:
                res.errors["recipient_name"] = "Please give the recipient's name."
        else:
            res.missing.append("recipient_name")

    # ---------------------------------------------------------------- discovery
    def _now_local(self, ctx: RequestContext) -> datetime:
        return ctx.now_utc.astimezone(ZoneInfo("Asia/Kolkata"))

    async def _options_for(self, flower: str, color: str | None, qty: int, day: date, city: str,
                           ctx: RequestContext, alt_reason: str | None = None) -> list[Option]:
        options: list[Option] = []
        for adapter in self.adapters.values():
            if not adapter.serves(city) or not adapter.can_deliver_on(day, self._now_local(ctx)):
                continue
            async with tool_call("florist.search_products", adapter.provider_key, False, ctx.tenant_id):
                products = adapter.products(flower, color)
            for p in products:
                if not p["in_stock"] or qty > p["max_quantity"]:
                    continue
                async with tool_call("florist.get_quote", adapter.provider_key, False, ctx.tenant_id):
                    q = await adapter.quote(p["flower"], p["color"], qty)
                options.append(Option(
                    option_id=f"{adapter.provider_key}|{p['flower']}|{p['color']}|{day.isoformat()}",
                    provider_key=adapter.provider_key, provider_name=adapter.display_name,
                    title=f"{qty} {p['color']} {_plural(p['flower'], qty)}",
                    subtitle=f"{adapter.display_name} · delivery {fmt_date(day)} · {fmt_money(p['unit_price_minor'], 'INR')}/stem",
                    price_minor=q["total_minor"], currency=q["currency"],
                    is_alternative=alt_reason is not None, alternative_reason=alt_reason,
                    data={"flower": p["flower"], "color": p["color"], "quantity": qty, "delivery_date": day.isoformat()},
                ))
        return sorted(options, key=lambda o: o.price_minor or 0)

    async def search(self, inputs: dict[str, Any], ctx: RequestContext) -> list[Option]:
        return await self._options_for(inputs["flower"], inputs.get("color"), inputs["quantity"],
                                       date.fromisoformat(inputs["delivery_date"]), inputs["city"], ctx)

    async def alternatives(self, inputs: dict[str, Any], ctx: RequestContext) -> list[Option]:
        flower, color, qty = inputs["flower"], inputs.get("color"), inputs["quantity"]
        day, city = date.fromisoformat(inputs["delivery_date"]), inputs["city"]
        out: list[Option] = []
        if color:
            out += await self._options_for(flower, None, qty, day, city, ctx,
                                           alt_reason=f"{color} {flower}s are not available; same flower, other colours")
            if not out:
                for other in sorted(set(FLOWERS.values()) - {flower}):
                    out += await self._options_for(other, color, qty, day, city, ctx,
                                                   alt_reason=f"Other {color} flowers")
        if not out:
            out += await self._options_for(flower, color, qty, day + timedelta(days=1), city, ctx,
                                           alt_reason="Next available delivery date")
        seen, unique = set(), []
        for o in out:
            if o.option_id not in seen:
                seen.add(o.option_id)
                unique.append(o)
        return unique[:6]

    # ---------------------------------------------------------------- proposal
    def _proposal(self, adapter: MockFloristAdapter, details: dict[str, Any], quote: dict[str, Any],
                  ctx: RequestContext) -> ProposedDetails:
        day = date.fromisoformat(details["delivery_date"])
        start = datetime.combine(day, time(9, 0), ZoneInfo(ctx.timezone))
        items = {i["type"]: i for i in quote["items"]}
        summary = [
            ("Provider", adapter.display_name),
            ("Product", f"{details['quantity']} {details['color']} {_plural(details['flower'], details['quantity'])}"),
            ("Unit price", fmt_money(details["unit_price_minor"], quote["currency"])),
            ("Delivery date", fmt_date(day) + (f" ({details['delivery_window']})" if details.get("delivery_window") else "")),
            ("Deliver to", details["address"]),
            ("Recipient", details["recipient_name"]),
            ("Delivery fee", fmt_money(items["DELIVERY_FEE"]["total_amount_minor"], quote["currency"])),
            ("GST (5%)", fmt_money(items["TAX"]["total_amount_minor"], quote["currency"])),
            ("Total", fmt_money(quote["total_minor"], quote["currency"])),
        ]
        return ProposedDetails(
            provider_key=adapter.provider_key,
            title=f"{details['quantity']} {details['color']} {_plural(details['flower'], details['quantity'])} for {details['recipient_name']}",
            details=details, items=quote["items"], total_minor=quote["total_minor"], currency=quote["currency"],
            scheduled_start_utc=start.astimezone(ZoneInfo("UTC")), timezone=ctx.timezone,
            summary=summary, terms=CANCEL_TERMS)

    async def propose(self, option: Option, inputs: dict[str, Any], ctx: RequestContext) -> ProposedDetails:
        adapter = self.adapters[option.provider_key]
        d = option.data
        async with tool_call("florist.get_quote", adapter.provider_key, False, ctx.tenant_id):
            quote = await adapter.quote(d["flower"], d["color"], d["quantity"])
        details = {
            "flower": d["flower"], "color": d["color"], "quantity": d["quantity"], "delivery_date": d["delivery_date"],
            "delivery_window": inputs.get("delivery_window"), "address": inputs["address"], "city": inputs["city"],
            "recipient_name": inputs["recipient_name"], "unit_price_minor": quote["items"][0]["unit_amount_minor"],
        }
        return self._proposal(adapter, details, quote, ctx)

    async def revalidate(self, proposed: ProposedDetails, ctx: RequestContext) -> RevalidateResult:
        adapter = self.adapters[proposed.provider_key]
        d = proposed.details
        products = [p for p in adapter.products(d["flower"], d["color"]) if p["in_stock"]]
        if (not products or not adapter.serves(d["city"])
                or not adapter.can_deliver_on(date.fromisoformat(d["delivery_date"]), self._now_local(ctx))):
            return RevalidateResult(status="UNAVAILABLE")
        async with tool_call("florist.get_quote", adapter.provider_key, False, ctx.tenant_id):
            quote = await adapter.quote(d["flower"], d["color"], d["quantity"], revalidation=True)
        if quote["total_minor"] != proposed.total_minor:
            new_details = {**d, "unit_price_minor": quote["items"][0]["unit_amount_minor"]}
            return RevalidateResult(status="PRICE_CHANGED", new_details=self._proposal(adapter, new_details, quote, ctx))
        return RevalidateResult(status="OK")

    def material_fields(self, details: dict[str, Any]) -> dict[str, Any]:
        return {k: details.get(k) for k in MATERIAL_KEYS}

    def matches_provider_record(self, details: dict[str, Any], record_details: dict[str, Any]) -> bool:
        return self.material_fields(details) == self.material_fields(record_details)

    # ------------------------------------------------------------- manage flows
    async def plan_manage(self, action: Action, booking: dict[str, Any], raw: dict[str, str],
                          ctx: RequestContext) -> ManagePlan:
        d = booking["details"]
        adapter = self.adapters[booking["provider_key"]]
        if action in (Action.TRACK_BOOKING, Action.GET_BOOKING_DETAILS):
            async with tool_call("florist.track_order", adapter.provider_key, False, ctx.tenant_id, booking["id"]):
                record = await adapter.get_booking(booking["provider_reference"])
            if record is None:
                return ManagePlan(kind="READ", message="The florist has no record of this order. Our team will check it.")
            day = date.fromisoformat(record.details["delivery_date"])
            today = today_in("Asia/Kolkata", ctx.now_utc)
            if record.status == "CANCELLED":
                status = "Cancelled"
            elif day < today:
                status = "Delivered"
            elif day == today:
                status = "Out for delivery today"
            else:
                status = f"Order placed, delivery on {fmt_date(day)}"
            return ManagePlan(kind="READ", message=(
                f"Order {booking['provider_reference']} ({booking['title']}): {status}. "
                f"Delivering to {record.details['address']}."))

        if booking["status"] != "CONFIRMED":
            return ManagePlan(kind="REFUSE", message="Only confirmed orders can be changed or cancelled.")
        if date.fromisoformat(d["delivery_date"]) <= today_in("Asia/Kolkata", ctx.now_utc):
            return ManagePlan(kind="REFUSE", message="This order is being delivered today, so it can no longer be changed or cancelled online.")

        if action == Action.CANCEL_BOOKING:
            refund = fmt_money(booking["total_amount_minor"], booking["currency"])
            proposed = ProposedDetails(
                provider_key=booking["provider_key"], title=f"Cancel: {booking['title']}", details=d,
                total_minor=booking["total_amount_minor"], currency=booking["currency"], timezone=ctx.timezone,
                summary=[("Order", booking["provider_reference"]), ("Product", booking["title"]),
                         ("Delivery date", fmt_date(date.fromisoformat(d["delivery_date"]))),
                         ("Refund", f"{refund} (full refund to the original payment method)")],
                terms=CANCEL_TERMS)
            return ManagePlan(kind="CONFIRM", operation="CANCEL", proposed=proposed,
                              message="Please confirm the cancellation.")

        if action == Action.UPDATE_BOOKING:
            new_address = raw.get("new_address") or raw.get("address")
            if not new_address:
                return ManagePlan(kind="ASK", missing_field="new_address", message=DESCRIPTOR.field("new_address").prompt)
            city = find_city(new_address, adapter.cities)
            if len(new_address.strip()) < 8 or not city:
                return ManagePlan(kind="ASK", missing_field="new_address",
                                  message=f"{adapter.display_name} delivers in: {', '.join(adapter.cities)}. "
                                          "Please give the full new address including the city.")
            new_details = {**d, "address": new_address.strip(), "city": city}
            proposed = ProposedDetails(
                provider_key=booking["provider_key"], title=f"Change address: {booking['title']}", details=new_details,
                total_minor=booking["total_amount_minor"], currency=booking["currency"], timezone=ctx.timezone,
                summary=[("Order", booking["provider_reference"]), ("Product", booking["title"]),
                         ("Old address", d["address"]), ("New address", new_address.strip()),
                         ("Price change", "None")],
                terms=CANCEL_TERMS)
            return ManagePlan(kind="CONFIRM", operation="UPDATE", proposed=proposed,
                              message="Please confirm the new delivery address.")

        return ManagePlan(kind="REFUSE", message="To change the delivery date, please cancel this order and place a new one.")

    async def propose_from_option(self, booking: dict[str, Any], option: Option, ctx: RequestContext) -> ProposedDetails:
        raise ValueError("Florist manage flows do not use options")

    # --------------------------------------------------------- offline parsing
    def offline_extract(self, text: str, ctx: RequestContext) -> dict[str, str]:
        out: dict[str, str] = {}
        lowered = text.lower()
        flower_re = "|".join(sorted(FLOWERS, key=len, reverse=True))
        m = re.search(rf"\b({flower_re})\b", lowered)
        if m:
            out["flower"] = m.group(1)
        m = re.search(rf"\b({'|'.join(COLORS)})\b", lowered)
        if m:
            out["color"] = m.group(1)
        m = re.search(rf"\b(\d{{1,4}}|a dozen|two dozen|dozen)\s+(?:stems?\s+of\s+)?(?:(?:{'|'.join(COLORS)})\s+)?(?:{flower_re}|stems?|flowers?)\b", lowered)
        if m:
            out["quantity"] = m.group(1)
        date_text = extract_date_text(text)
        if date_text:
            out["delivery_date"] = date_text
        time_text = extract_time_text(text)
        if time_text:
            out["delivery_time"] = time_text
        m = re.search(r"(?:new address(?: is)?|change (?:the |my )?(?:delivery )?address to|address to)\s*:?\s+(.+?)\s*$", text, re.I)
        if m:
            out["new_address"] = m.group(1).strip(" .")
        else:
            m = re.search(r"(?:deliver(?:ed|y)?(?: it| them)?(?: to)?(?: the)? address|address(?: is)?|deliver(?:ed)?(?: it| them)? to|send(?: it| them)? to)\s*:?\s+(.+?)(?=\s+for\s+[A-Z]|\s+(?:tomorrow|today|on|by|before)\b|[;]|$)", text, re.I)
            if m and (find_city(m.group(1)) or re.search(r"\d", m.group(1))):
                out["address"] = m.group(1).strip(" .")
        for m in re.finditer(r"\b(?:for|to)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b", text):
            first = m.group(1).split()[0]
            if first not in NAME_STOPWORDS and not find_city(m.group(1)):
                out["recipient_name"] = m.group(1)
                break
        m = re.search(r"recipient(?:'s)?(?: name)?(?: is)?\s*:?\s+([A-Za-z][A-Za-z .'-]{1,58})", text, re.I)
        if m:
            out["recipient_name"] = m.group(1).strip()
        return out
