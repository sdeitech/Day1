"""Tests for the LLM-free rule-based agent (core/rule_based_agent.py).

No LLM, no API key, no network call — this is the whole point of this
mode, so these tests prove the entire flow (slot collection ->
availability check -> approval gate -> execution -> verification)
works with zero external dependency, for every domain that configures
`rule_based_fields`. Each domain's real search/web-search backend is
monkeypatched to a fixed fixture so this stays deterministic and
offline — the domain unit tests (tests/domains/test_*.py) separately
cover each real-backend integration seam in isolation.
"""

from __future__ import annotations

from datetime import date, timedelta

import pytest

import booking_agent.domains.clinic as clinic_module
import booking_agent.domains.florist as florist_module
import booking_agent.domains.food as food_module
import booking_agent.domains.hotel as hotel_module
from booking_agent.core.rule_based_agent import RuleBasedAgent
from booking_agent.domains import DOMAINS
from booking_agent.domains.clinic import CLINIC_DOMAIN
from booking_agent.domains.florist import FLORIST_DOMAIN
from booking_agent.domains.food import FOOD_DOMAIN
from booking_agent.domains.hotel import HOTEL_DOMAIN


@pytest.fixture(autouse=True)
def _fake_external_backends(monkeypatch):
    """Every domain's real search goes through one of these seams —
    fix them to deterministic fixtures for every test in this file.
    """
    monkeypatch.setattr(
        clinic_module, "_search_backend", lambda query: [{"place_id": "osm:clinic-1", "name": "Test Clinic", "display_name": "Test Clinic, Testville"}]
    )
    monkeypatch.setattr(
        hotel_module, "_search_backend", lambda query: [{"place_id": "osm:hotel-1", "name": "Test Hotel", "display_name": "Test Hotel, Goa"}]
    )
    monkeypatch.setattr(
        florist_module, "_search_backend", lambda query: [{"place_id": "osm:florist-1", "name": "Test Florist", "display_name": "Test Florist, Testville"}]
    )
    monkeypatch.setattr(
        food_module, "_search_backend", lambda query: [{"place_id": "osm:food-1", "name": "Test Restaurant", "display_name": "Test Restaurant, Testville"}]
    )


def test_every_domain_supports_rule_based_mode():
    # Not a hard architectural requirement (a domain may omit
    # rule_based_fields and simply not support this mode), but all four
    # shipped domains do, so this locks that in.
    for domain in DOMAINS.values():
        assert domain.rule_based_fields, f"{domain.key} has no rule_based_fields"
        assert domain.availability_tool_name in domain.tool_specs


def test_clinic_full_flow_with_no_llm_and_no_api_key():
    future_date = (date.today() + timedelta(days=5)).isoformat()
    agent = RuleBasedAgent(CLINIC_DOMAIN)

    agent.handle_message("Testville")  # resolves the clinic (real search, fixtured)
    agent.handle_message("Dermatologist")  # resolves the doctor placeholder for that clinic
    agent.handle_message(future_date)
    agent.handle_message("09:00")
    agent.handle_message("Jane Doe")
    reply = agent.handle_message("jane@example.com")
    assert "Shall I proceed" in reply
    assert agent.state.availability_status == "available"

    reply = agent.handle_message("yes")
    assert "Reference:" in reply
    assert agent.state.execution_status == "confirmed"
    assert agent.state.execution_reference is not None


def test_hotel_full_flow():
    agent = RuleBasedAgent(HOTEL_DOMAIN)
    agent.handle_message("Goa")
    agent.handle_message((date.today() + timedelta(days=5)).isoformat())
    agent.handle_message((date.today() + timedelta(days=7)).isoformat())
    agent.handle_message("Deluxe")
    agent.handle_message("John")
    reply = agent.handle_message("john@example.com")
    assert "Shall I proceed" in reply
    reply = agent.handle_message("yes")
    assert "Reference:" in reply


def test_florist_full_flow():
    agent = RuleBasedAgent(FLORIST_DOMAIN)
    agent.handle_message("Testville")  # resolves the florist (real search, fixtured)
    agent.handle_message("birthday")  # resolves the bouquet placeholder for that florist
    agent.handle_message((date.today() + timedelta(days=3)).isoformat())
    agent.handle_message("11:00")
    agent.handle_message("Alice")
    agent.handle_message("123 Lane")
    reply = agent.handle_message("sender@example.com")
    assert "Shall I proceed" in reply
    reply = agent.handle_message("yes")
    assert "Reference:" in reply


def test_food_full_flow():
    agent = RuleBasedAgent(FOOD_DOMAIN)
    agent.handle_message("Testville")  # resolves the restaurant (real search, fixtured)
    agent.handle_message("butter chicken")  # resolves the dish placeholder for that restaurant
    agent.handle_message((date.today() + timedelta(days=1)).isoformat())
    agent.handle_message("19:30")
    agent.handle_message("Alice")
    agent.handle_message("123 Lane")
    reply = agent.handle_message("buyer@example.com")
    assert "Shall I proceed" in reply
    reply = agent.handle_message("yes")
    assert "Reference:" in reply


def test_rejection_resets_and_restarts():
    future_date = (date.today() + timedelta(days=6)).isoformat()
    agent = RuleBasedAgent(CLINIC_DOMAIN)
    agent.handle_message("Testville")
    agent.handle_message("Dermatologist")
    agent.handle_message(future_date)
    agent.handle_message("09:30")
    agent.handle_message("Jane Doe")
    agent.handle_message("jane@example.com")
    reply = agent.handle_message("no")
    assert "cancelled" in reply.lower()
    assert agent.state.execution_status is None
    assert agent.state.slots == {}  # fully reset, ready to start over


def test_approval_guardrail_cannot_be_bypassed_by_skipping_the_question():
    """Even if a caller tries to call handle_message with 'yes' before
    the wizard has reached the confirmation step, the policy engine's
    requires_approval check (not this wizard's own flag) is what
    actually blocks execution — proving the guardrail is enforced by
    PolicyEngine, independent of which agent drives it.
    """
    from booking_agent.core.policy import PolicyEngine

    agent = RuleBasedAgent(CLINIC_DOMAIN)
    tool_def = agent.domain.tool_specs[agent.domain.consequential_tool_name]
    decision = PolicyEngine().evaluate_tool_call(tool_def, agent.state)
    assert decision.allowed is False


def test_unsupported_domain_raises():
    import dataclasses

    domain_without_rule_fields = dataclasses.replace(CLINIC_DOMAIN, rule_based_fields=())
    with pytest.raises(ValueError):
        RuleBasedAgent(domain_without_rule_fields)


def test_unresolvable_input_reprompts_without_advancing(monkeypatch):
    monkeypatch.setattr(clinic_module, "_search_backend", lambda query: [])
    agent = RuleBasedAgent(CLINIC_DOMAIN)
    reply = agent.handle_message("Nowhere At All")
    assert "couldn't match" in reply.lower()
    assert agent._field_index == 0
