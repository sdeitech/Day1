"""Architecture tests: a third domain plugs in without changing core, orchestration or booking engine."""
from __future__ import annotations

import pathlib
import re
from datetime import date, datetime, time, timezone
from typing import Any
from zoneinfo import ZoneInfo

from app.core.timeutil import extract_date_text, resolve_date
from app.domains.common.contracts import (
    Action, DomainDescriptor, DomainModule, FieldSpec, ManagePlan, NormalizeResult, Option, ProposedDetails,
    RequestContext, RevalidateResult,
)
from app.integrations.providers.mock.base import MockProviderBase
from app.integrations.registry import register_adapter
from tests.conftest import booking_row, new_chat, of_type

CORE_DIRS = ["app/core", "app/orchestration", "app/booking"]


def test_core_has_no_domain_specific_code():
    root = pathlib.Path(__file__).resolve().parents[2]
    for d in CORE_DIRS:
        for f in (root / d).rglob("*.py"):
            src = f.read_text()
            assert not re.search(r"app\.domains\.(florist|doctor)", src), f
            assert not re.search(r"[\"'](florist|doctor)[\"']", src), f


class MockSalonAdapter(MockProviderBase):
    domain = "sample_salon"
    ref_prefix = "SAL"
    provider_key = "mock_salon"
    display_name = "Sample Salon (TEST provider)"


_CREATE = [Action.CREATE_BOOKING]


class SalonDomain(DomainModule):
    descriptor = DomainDescriptor(
        domain_id="sample_salon", display_name="Salon", description="Book a haircut (test-only sample domain).",
        fields=[FieldSpec(name="visit_date", label="Date", description="date", prompt="Which date?", required_for=_CREATE),
                FieldSpec(name="customer_name", label="Name", description="name", prompt="Your name?", required_for=_CREATE)],
        supported_actions=[Action.CREATE_BOOKING], offline_keywords=["haircut", "salon"], provider_keys=["mock_salon"])

    def normalize(self, action, raw, ctx) -> NormalizeResult:
        res = NormalizeResult()
        if raw.get("visit_date"):
            res.inputs["visit_date"] = resolve_date(raw["visit_date"], ctx.timezone, ctx.now_utc).value.isoformat()
        else:
            res.missing.append("visit_date")
        if raw.get("customer_name"):
            res.inputs["customer_name"] = raw["customer_name"]
        else:
            res.missing.append("customer_name")
        return res

    async def search(self, inputs, ctx):
        return [Option(option_id="cut-10", provider_key="mock_salon", provider_name="Sample Salon", title="Haircut 10:00",
                       price_minor=50000, currency="INR", data={"slot": "10:00"})]

    async def alternatives(self, inputs, ctx):
        return []

    async def propose(self, option, inputs, ctx) -> ProposedDetails:
        details = {"visit_date": inputs["visit_date"], "slot": option.data["slot"], "customer_name": inputs["customer_name"]}
        start = datetime.combine(date.fromisoformat(inputs["visit_date"]), time(10), ZoneInfo(ctx.timezone))
        return ProposedDetails(provider_key="mock_salon", title="Haircut", details=details, total_minor=50000,
                               currency="INR", scheduled_start_utc=start, timezone=ctx.timezone,
                               summary=[("Service", "Haircut")])

    async def revalidate(self, proposed, ctx):
        return RevalidateResult(status="OK")

    def material_fields(self, details):
        return dict(details)

    def matches_provider_record(self, details, record_details):
        return details == record_details

    async def plan_manage(self, action, booking, raw, ctx):
        return ManagePlan(kind="REFUSE", message="not supported")

    async def propose_from_option(self, booking, option, ctx):
        raise ValueError

    def offline_extract(self, text: str, ctx: RequestContext) -> dict[str, str]:
        out: dict[str, Any] = {}
        d = extract_date_text(text)
        if d:
            out["visit_date"] = d
        m = re.search(r"\bfor ([A-Z][a-z]+)", text)
        if m:
            out["customer_name"] = m.group(1)
        return out


async def test_third_domain_registers_and_books(client, runtime):
    register_adapter(MockSalonAdapter())
    runtime.registry.register(SalonDomain())
    try:
        chat = await new_chat(client)
        msgs = await chat.say("Book a haircut at the salon tomorrow for Asha")
        options = of_type(msgs, "options")[0]
        conf = of_type(await chat.select(options), "confirmation")[0]
        await chat.approve(conf)
        b = await booking_row(conf["booking_id"])
        assert b["domain_id"] == "sample_salon" and b["status"] == "CONFIRMED"
        assert b["provider_reference"].startswith("MOCK-SAL-")
    finally:
        runtime.registry.unregister("sample_salon")
