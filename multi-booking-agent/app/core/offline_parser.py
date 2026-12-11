"""OFFLINE intent parser (no LLM). Clearly labelled fallback used when no Anthropic key is set.

Keyword rules only: it understands far less than the Claude parser.
Domain keywords and field extraction come from the Domain Registry, so this file has no domain names.
"""
from __future__ import annotations

import re

from app.core.domain_registry import DomainRegistry
from app.core.state import IntentParseResult, ParsedIntent
from app.domains.common.contracts import Action, RequestContext

UNSUPPORTED = ["restaurant", "dinner reservation", "table for", "hotel", "salon", "haircut", "flight", "train",
               "bus ticket", "movie", "cab", "taxi", "spa"]
MEDICAL_ADVICE = [r"\bwhat (?:medicine|medication|tablet)", r"\bshould i take\b", r"\bdiagnos", r"\bprescri",
                  r"\bis (?:it|this) serious\b", r"\bwhat dose\b", r"\bdo i have\b", r"\btreat(?:ment)? for\b",
                  r"\bcure for\b"]
AMBIGUOUS_BOOKING = [r"\bappointment\b", r"\bbook\b", r"\barrange\b", r"\breserve\b", r"\bschedule\b", r"\border\b"]

ACTION_RULES: list[tuple[str, Action]] = [
    (r"\bcancel", Action.CANCEL_BOOKING),
    (r"\b(?:reschedule|move (?:my|the) appointment|change (?:the |my )?(?:appointment )?(?:time|date|slot))", Action.RESCHEDULE_BOOKING),
    (r"\b(?:change|update|modify)\b.*\baddress\b|\bnew address\b", Action.UPDATE_BOOKING),
    (r"\b(?:track|where is|status of|order status)\b", Action.TRACK_BOOKING),
    (r"\b(?:details of|show (?:me )?my (?:appointment|order|booking)|my appointment details)\b", Action.GET_BOOKING_DETAILS),
    (r"\b(?:book|order|send|deliver|arrange|reserve|buy|get me|schedule)\b", Action.CREATE_BOOKING),
    (r"\b(?:find|search|show|nearest|near me|available|availability|list)\b", Action.SEARCH),
]


def _action(text: str) -> Action | None:
    lowered = text.lower()
    for pattern, action in ACTION_RULES:
        if re.search(pattern, lowered):
            return action
    return None


class OfflineIntentParser:
    name = "offline"

    def __init__(self, registry: DomainRegistry):
        self.registry = registry

    def parse(self, text: str, ctx: RequestContext) -> IntentParseResult:
        lowered = text.lower()
        if any(re.search(p, lowered) for p in MEDICAL_ADVICE):
            return IntentParseResult(intents=[], is_booking_related=False, out_of_scope="medical_advice", parser="offline")

        action = _action(text)
        ref = re.search(r"\bMOCK-[A-Z]+-\d+\b", text)
        intents: list[ParsedIntent] = []
        for module in self.registry.all():
            d = module.descriptor
            if any(re.search(rf"\b{re.escape(k)}\b", lowered) for k in d.offline_keywords):
                intents.append(ParsedIntent(domain=d.domain_id, action=action,
                                            fields=module.offline_extract(text, ctx),
                                            booking_reference=ref.group(0) if ref else None, confidence=0.7))
        registered = {k for m in self.registry.all() for k in m.descriptor.offline_keywords}
        for word in UNSUPPORTED:
            if word in lowered and word not in registered:  # a newly registered domain wins
                intents.append(ParsedIntent(unsupported_domain=word, action=Action.CREATE_BOOKING, confidence=0.7))
                break

        if not any(i.domain for i in intents):
            # Booking words without a clear domain: keep the action and any generic fields (dates etc.).
            if action or any(re.search(p, lowered) for p in AMBIGUOUS_BOOKING):
                fields: dict[str, str] = {}
                for module in self.registry.all():
                    fields.update(module.offline_extract(text, ctx))
                intents.insert(0, ParsedIntent(domain=None, action=action, fields=fields,
                                               booking_reference=ref.group(0) if ref else None, confidence=0.4))
        related = bool(intents)
        return IntentParseResult(intents=intents, is_booking_related=related,
                                 out_of_scope="none" if related else "other", parser="offline")

    def extract_fields(self, domain_id: str, text: str, ctx: RequestContext) -> dict[str, str]:
        return self.registry.get(domain_id).offline_extract(text, ctx)
