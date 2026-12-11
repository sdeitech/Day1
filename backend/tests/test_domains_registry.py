import pytest

from booking_agent.domains import DOMAINS, get_domain


def test_all_four_use_cases_registered():
    assert set(DOMAINS) == {"clinic", "hotel", "florist", "food"}


def test_get_domain_returns_matching_key():
    for key in DOMAINS:
        assert get_domain(key).key == key


def test_get_domain_unknown_raises():
    with pytest.raises(ValueError):
        get_domain("not_a_domain")


def test_each_domain_has_required_contract_fields():
    for domain in DOMAINS.values():
        assert domain.required_fields
        assert domain.consequential_tool_name in domain.tool_specs
        assert domain.system_prompt
        assert domain.greeting
        assert all(spec.name == name for name, spec in domain.tool_specs.items())


def test_each_domain_has_exactly_one_tool_requiring_approval():
    for domain in DOMAINS.values():
        approval_tools = [name for name, spec in domain.tool_specs.items() if spec.requires_approval]
        assert len(approval_tools) == 1
        assert approval_tools[0] == domain.consequential_tool_name
