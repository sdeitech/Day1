"""Routing with the OFFLINE keyword parser (no LLM). Real-model routing is not covered by these tests."""
from datetime import datetime, timezone

from app.domains.common.contracts import Action, RequestContext
from app.orchestration.runtime import rt

CTX = RequestContext(tenant_id="t", user_id="u", timezone="Asia/Kolkata", now_utc=datetime.now(timezone.utc))


def parse(text):
    return rt().offline.parse(text, CTX)


def test_flowers_route_to_florist():
    r = parse("Book a bouquet of 20 red roses for tomorrow")
    assert [i.domain for i in r.intents] == ["florist"]
    i = r.intents[0]
    assert i.action == Action.CREATE_BOOKING
    assert i.fields["quantity"] == "20" and i.fields["color"] == "red" and i.fields["flower"] == "roses"


def test_cardiologist_routes_to_doctor():
    r = parse("Book an appointment with a cardiologist next Monday in Bangalore")
    assert [i.domain for i in r.intents] == ["doctor"]
    assert r.intents[0].fields["specialty"] == "cardiology"
    assert r.intents[0].fields["city"] == "Bengaluru"


def test_ambiguous_request_has_no_domain():
    r = parse("Book an appointment next Monday")
    assert len(r.intents) == 1 and r.intents[0].domain is None


def test_multi_intent_with_unsupported_domain():
    r = parse("Book flowers for my anniversary and reserve a restaurant for dinner")
    assert [i.domain for i in r.intents if i.domain] == ["florist"]
    assert any(i.unsupported_domain == "restaurant" for i in r.intents)


def test_medical_advice_is_out_of_scope():
    r = parse("What medicine should I take for chest pain?")
    assert r.out_of_scope == "medical_advice" and not r.intents


def test_manage_actions():
    assert parse("Cancel my flower order").intents[0].action == Action.CANCEL_BOOKING
    assert parse("Reschedule my doctor appointment").intents[0].action == Action.RESCHEDULE_BOOKING
    assert parse("Change my flower delivery address").intents[0].action == Action.UPDATE_BOOKING
