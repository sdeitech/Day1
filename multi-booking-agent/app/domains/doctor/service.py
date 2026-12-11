"""Doctor appointment rules (administrative only). Uses the shared Booking Engine for transactions."""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from app.core.timeutil import extract_date_text, extract_time_text, fmt_date, fmt_local, fmt_money, parse_time_pref, resolve_date
from app.domains.common.contracts import (
    Action, DomainModule, ManagePlan, NormalizeResult, Option, ProposedDetails, RequestContext, RevalidateResult,
)
from app.domains.common.text import clean_name, find_city
from app.domains.doctor.schemas import DESCRIPTOR, SPECIALTY_LABELS, SPECIALTY_WORDS
from app.integrations.providers.mock.clinic import CLINIC_TZ, MIN_CANCEL_NOTICE, MockClinicAdapter
from app.observability.audit import tool_call

MATERIAL_KEYS = ("doctor_id", "doctor_name", "specialty", "clinic", "city", "slot_start_utc", "patient_name", "fee_minor")
TERMS = ("Free cancellation or rescheduling up to 2 hours before the appointment. "
         "The consultation fee is paid at the clinic. This service only books appointments; it gives no medical advice.")
MAX_OPTIONS = 8


def _specialty(text: str) -> str | None:
    lowered = text.lower()
    for word in sorted(SPECIALTY_WORDS, key=len, reverse=True):
        if re.search(rf"\b{re.escape(word)}s?\b", lowered):
            return SPECIALTY_WORDS[word]
    return None


def _in_window(slot_utc: datetime, window: dict | None) -> bool:
    if not window:
        return True
    hhmm = slot_utc.astimezone(CLINIC_TZ).strftime("%H:%M")
    return window["start"] <= hhmm < window["end"]


class DoctorDomain(DomainModule):
    descriptor = DESCRIPTOR

    def __init__(self, adapter: MockClinicAdapter):
        self.adapter = adapter

    # ------------------------------------------------------------------ inputs
    def _resolve_day(self, text: str, ctx: RequestContext, field: str, res: NormalizeResult) -> date | None:
        rd = resolve_date(text, ctx.timezone, ctx.now_utc)
        if rd.error:
            res.errors[field] = rd.error
        elif rd.ambiguous:
            res.errors[field] = "Which date exactly: " + " or ".join(fmt_date(d) for d in rd.candidates) + "?"
        elif rd.value is None:
            res.errors[field] = "I could not understand the date. Please give a date like 'next Monday' or '15 Dec'."
        else:
            return rd.value
        return None

    def normalize(self, action: Action, raw: dict[str, str], ctx: RequestContext) -> NormalizeResult:
        res = NormalizeResult()
        if action not in (Action.CREATE_BOOKING, Action.SEARCH, Action.DISCOVER, Action.CHECK_AVAILABILITY):
            return res
        if raw.get("doctor_name"):
            res.inputs["doctor_name"] = raw["doctor_name"].strip()
        if raw.get("specialty"):
            spec = _specialty(raw["specialty"])
            if spec:
                res.inputs["specialty"] = spec
            else:
                res.errors["specialty"] = ("I can book these specialties: "
                                           + ", ".join(SPECIALTY_LABELS[s] for s in self.adapter.specialties()) + ".")
        elif not raw.get("doctor_name"):
            res.missing.append("specialty")

        if raw.get("city"):
            city = find_city(raw["city"])
            if city and city in self.adapter.cities():
                res.inputs["city"] = city
            else:
                res.errors["city"] = "Our test clinics are in: " + ", ".join(self.adapter.cities()) + "."
        else:
            res.missing.append("city")

        if raw.get("appointment_date"):
            day = self._resolve_day(raw["appointment_date"], ctx, "appointment_date", res)
            if day:
                res.inputs["appointment_date"] = day.isoformat()
        else:
            res.missing.append("appointment_date")

        window = parse_time_pref(raw.get("time_pref"))
        if window:
            res.inputs["time_window"] = window

        if action == Action.CREATE_BOOKING:
            if raw.get("patient_name"):
                name = clean_name(raw["patient_name"])
                if name:
                    res.inputs["patient_name"] = name
                else:
                    res.errors["patient_name"] = "Please give the patient's full name."
            else:
                res.missing.append("patient_name")
        return res

    # ---------------------------------------------------------------- discovery
    async def _slot_options(self, doctors: list[dict], day: date, window: dict | None, ctx: RequestContext,
                            alt_reason: str | None = None) -> list[Option]:
        options: list[Option] = []
        for doc in doctors:
            async with tool_call("doctor.get_slots", self.adapter.provider_key, False, ctx.tenant_id):
                slots = await self.adapter.get_slots(doc["id"], day, ctx.now_utc)
            for s in slots:
                if not _in_window(s, window):
                    continue
                options.append(Option(
                    option_id=f"{doc['id']}|{s.isoformat()}", provider_key=self.adapter.provider_key,
                    provider_name=self.adapter.display_name,
                    title=f"{doc['name']} · {SPECIALTY_LABELS[doc['specialty']]}",
                    subtitle=f"{doc['clinic']} · {fmt_local(s, ctx.timezone)}",
                    price_minor=doc["fee_minor"], currency="INR", starts_at_utc=s.isoformat(),
                    is_alternative=alt_reason is not None, alternative_reason=alt_reason,
                    data={"doctor_id": doc["id"], "slot_start_utc": s.isoformat()}))
        options.sort(key=lambda o: o.starts_at_utc or "")
        return options[:MAX_OPTIONS]

    def _doctors(self, inputs: dict[str, Any]) -> list[dict]:
        return self.adapter.search_doctors(inputs.get("specialty"), inputs.get("city"), inputs.get("doctor_name"))

    async def search(self, inputs: dict[str, Any], ctx: RequestContext) -> list[Option]:
        async with tool_call("doctor.search_doctors", self.adapter.provider_key, False, ctx.tenant_id):
            doctors = self._doctors(inputs)
        return await self._slot_options(doctors, date.fromisoformat(inputs["appointment_date"]),
                                         inputs.get("time_window"), ctx)

    async def alternatives(self, inputs: dict[str, Any], ctx: RequestContext) -> list[Option]:
        doctors = self._doctors(inputs)
        if not doctors and inputs.get("doctor_name"):
            doctors = self.adapter.search_doctors(inputs.get("specialty"), inputs.get("city"))
        day = date.fromisoformat(inputs["appointment_date"])
        if inputs.get("time_window"):
            same_day_any_time = await self._slot_options(doctors, day, None, ctx,
                                                         alt_reason="Same day, other times")
            if same_day_any_time:
                return same_day_any_time
        for i in range(1, 8):
            opts = await self._slot_options(doctors, day + timedelta(days=i), inputs.get("time_window"), ctx,
                                            alt_reason="Next available date")
            if opts:
                return opts
        return []

    # ---------------------------------------------------------------- proposal
    def _proposal(self, details: dict[str, Any], ctx: RequestContext, title_prefix: str = "") -> ProposedDetails:
        start = datetime.fromisoformat(details["slot_start_utc"])
        summary = [
            ("Provider", self.adapter.display_name),
            ("Doctor", details["doctor_name"]),
            ("Specialty", SPECIALTY_LABELS[details["specialty"]]),
            ("Clinic", details["clinic"]),
            ("Date and time", fmt_local(start, ctx.timezone)),
            ("Patient", details["patient_name"]),
            ("Consultation fee", f"{fmt_money(details['fee_minor'], 'INR')} (pay at clinic)"),
        ]
        return ProposedDetails(
            provider_key=self.adapter.provider_key,
            title=f"{title_prefix}{details['doctor_name']} on {fmt_local(start, ctx.timezone)}",
            details=details, total_minor=None, currency=None, scheduled_start_utc=start, timezone=ctx.timezone,
            summary=summary, terms=TERMS)

    async def propose(self, option: Option, inputs: dict[str, Any], ctx: RequestContext) -> ProposedDetails:
        doc = self.adapter.doctor(option.data["doctor_id"])
        details = {"doctor_id": doc["id"], "doctor_name": doc["name"], "specialty": doc["specialty"],
                   "clinic": doc["clinic"], "city": doc["city"], "slot_start_utc": option.data["slot_start_utc"],
                   "patient_name": inputs["patient_name"], "fee_minor": doc["fee_minor"]}
        return self._proposal(details, ctx)

    async def revalidate(self, proposed: ProposedDetails, ctx: RequestContext) -> RevalidateResult:
        d = proposed.details
        async with tool_call("doctor.get_slots", self.adapter.provider_key, False, ctx.tenant_id):
            free = await self.adapter.slot_is_free(d["doctor_id"], d["slot_start_utc"])
        return RevalidateResult(status="OK" if free else "UNAVAILABLE")

    def material_fields(self, details: dict[str, Any]) -> dict[str, Any]:
        return {k: details.get(k) for k in MATERIAL_KEYS}

    def matches_provider_record(self, details: dict[str, Any], record_details: dict[str, Any]) -> bool:
        return self.material_fields(details) == self.material_fields(record_details)

    # ------------------------------------------------------------- manage flows
    async def plan_manage(self, action: Action, booking: dict[str, Any], raw: dict[str, str],
                          ctx: RequestContext) -> ManagePlan:
        d = booking["details"]
        start = datetime.fromisoformat(d["slot_start_utc"])
        if action in (Action.TRACK_BOOKING, Action.GET_BOOKING_DETAILS):
            async with tool_call("doctor.get_appointment", self.adapter.provider_key, False, ctx.tenant_id, booking["id"]):
                record = await self.adapter.get_booking(booking["provider_reference"])
            if record is None:
                return ManagePlan(kind="READ", message="The clinic has no record of this appointment. Our team will check it.")
            rs = datetime.fromisoformat(record.details["slot_start_utc"])
            state = "Cancelled" if record.status == "CANCELLED" else "Booked"
            return ManagePlan(kind="READ", message=(
                f"Appointment {booking['provider_reference']}: {state}. {record.details['doctor_name']} at "
                f"{record.details['clinic']}, {fmt_local(rs, ctx.timezone)}, patient {record.details['patient_name']}."))

        if booking["status"] != "CONFIRMED":
            return ManagePlan(kind="REFUSE", message="Only confirmed appointments can be changed or cancelled.")
        if start - ctx.now_utc < MIN_CANCEL_NOTICE:
            return ManagePlan(kind="REFUSE", message="This appointment starts within 2 hours, so it can no longer be changed online. Please call the clinic.")

        if action == Action.CANCEL_BOOKING:
            proposed = ProposedDetails(
                provider_key=booking["provider_key"], title=f"Cancel: {booking['title']}", details=d,
                timezone=ctx.timezone, scheduled_start_utc=start,
                summary=[("Appointment", booking["provider_reference"]), ("Doctor", d["doctor_name"]),
                         ("Date and time", fmt_local(start, ctx.timezone)), ("Patient", d["patient_name"]),
                         ("Cancellation fee", "None")],
                terms=TERMS)
            return ManagePlan(kind="CONFIRM", operation="CANCEL", proposed=proposed,
                              message="Please confirm the cancellation.")

        if action == Action.RESCHEDULE_BOOKING:
            text = raw.get("new_date") or raw.get("appointment_date")
            if not text:
                return ManagePlan(kind="ASK", missing_field="new_date", message=DESCRIPTOR.field("new_date").prompt)
            res = NormalizeResult()
            day = self._resolve_day(text, ctx, "new_date", res)
            if day is None:
                return ManagePlan(kind="ASK", missing_field="new_date", message=res.errors["new_date"])
            doc = self.adapter.doctor(d["doctor_id"])
            window = parse_time_pref(raw.get("time_pref"))
            options = await self._slot_options([doc], day, window, ctx)
            if not options:
                for i in range(1, 8):
                    options = await self._slot_options([doc], day + timedelta(days=i), window, ctx,
                                                       alt_reason="Next available date for this doctor")
                    if options:
                        break
            if not options:
                return ManagePlan(kind="REFUSE", message=f"{doc['name']} has no free slots in the next week.")
            return ManagePlan(kind="OPTIONS", operation="RESCHEDULE", options=options,
                              message=f"Here are new times with {doc['name']}. Choose one:")

        return ManagePlan(kind="REFUSE", message="To change the time, ask to reschedule. To see another doctor, cancel and book again.")

    async def propose_from_option(self, booking: dict[str, Any], option: Option, ctx: RequestContext) -> ProposedDetails:
        d = booking["details"]
        new_details = {**d, "slot_start_utc": option.data["slot_start_utc"]}
        p = self._proposal(new_details, ctx, title_prefix="Reschedule: ")
        old = datetime.fromisoformat(d["slot_start_utc"])
        p.summary.insert(4, ("Old date and time", fmt_local(old, ctx.timezone)))
        p.summary[5] = ("New date and time", fmt_local(datetime.fromisoformat(option.data["slot_start_utc"]), ctx.timezone))
        return p

    # --------------------------------------------------------- offline parsing
    def offline_extract(self, text: str, ctx: RequestContext) -> dict[str, str]:
        out: dict[str, str] = {}
        spec = _specialty(text)
        if spec:
            out["specialty"] = spec
        m = re.search(r"\bdr\.?\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)", text)
        if m:
            out["doctor_name"] = m.group(1)
        city = find_city(text)
        if city:
            out["city"] = city
        date_text = extract_date_text(text)
        if date_text:
            out["appointment_date"] = date_text
            out["new_date"] = date_text
        time_text = extract_time_text(text)
        if time_text:
            out["time_pref"] = time_text
        m = re.search(r"(?:patient(?:'s)?(?: name)?(?: is)?|name is|for patient)\s*:?\s+([A-Za-z][A-Za-z .'-]{1,58})", text, re.I)
        if m:
            out["patient_name"] = m.group(1).strip()
        return out
