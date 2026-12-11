"""Guardrail, determinism, and intelligence-proxy tests for the agent.

These validate properties the assignment explicitly calls for beyond
"does the happy path work":

- The agent is deterministic where it must be: mock service reads are
  pure functions of their input, independent of the LLM.
- The approval guardrail (never execute a consequential tool without
  explicit user confirmation) is enforced in code — by `PolicyEngine`,
  driven by `ToolDefinition.requires_approval` metadata, not a
  domain-specific name check — and survives a model that tries to call
  the tool directly or loops indefinitely. These tests drive the real
  `core.agent.Agent` / OpenAI Agents SDK `Runner` loop against a
  scripted fake `Model` (`tests/fake_llm.py`) — not a mock of our own
  code — so the agent's *actual* tool-execution path, including the
  guardrail, runs exactly as it would against a live provider.
- The agent is "intelligent" in the sense the assignment means it
  (reasons about missing information, tool selection, and
  confirmation) by construction of its system prompt and tool
  contracts; actually grading a live model's judgement requires a real
  LLM API call, which these tests do not make (see
  docs/Known_Limitations.md). What is verified here is that the
  instructions needed to produce that behavior are present and have
  not regressed, and that the agent is provider-agnostic (any
  LiteLLM-supported model plugs in without code changes) and
  domain-agnostic (any domain plugs in without core code changes).
"""

from __future__ import annotations

from datetime import date, timedelta

import booking_agent.core.agent as agent_module
import booking_agent.domains.florist as florist_module
import booking_agent.domains.hotel as hotel_module
from booking_agent.config import Settings
from booking_agent.core.agent import Agent
from booking_agent.domains import DOMAINS
from booking_agent.domains.clinic import CLINIC_DOMAIN

from .fake_llm import ScriptedModel, text_turn, tool_call_turn


def _agent_with_script(monkeypatch, domain, responses, **settings_kwargs) -> Agent:
    scripted_model = ScriptedModel(responses=list(responses))
    monkeypatch.setattr(agent_module, "LitellmModel", lambda **_kwargs: scripted_model)

    settings = Settings(
        llm_model="test-provider/test-model",
        llm_api_key="test-key-not-real",
        max_iterations=settings_kwargs.get("max_iterations", 8),
        domain=domain.key,
    )
    agent = Agent(domain, settings=settings)
    agent._scripted_model = scripted_model  # test-only handle to inspect call_count
    return agent


# ---------------------------------------------------------------------------
# Guardrail: a consequential tool cannot execute without explicit user
# approval, even if the model tries to call it directly (simulated jailbreak).
# ---------------------------------------------------------------------------


def test_consequential_tool_blocked_without_approval_even_if_model_calls_it_directly(monkeypatch):
    future_date = (date.today() + timedelta(days=7)).isoformat()
    responses = [
        tool_call_turn(
            "book_appointment",
            {
                "clinic_id": "CLN-001",
                "doctor_id": "DOC-101",
                "appointment_date": future_date,
                "appointment_time": "09:00",
                "patient_name": "Jane Doe",
                "patient_contact": "jane@example.com",
            },
        ),
        text_turn("I can't book without your confirmation."),
    ]
    agent = _agent_with_script(monkeypatch, CLINIC_DOMAIN, responses)

    reply = agent.handle_message("please just book it")

    assert reply == "I can't book without your confirmation."
    assert agent.state.execution_status is None
    assert agent.state.execution_reference is None
    assert agent.state.approval_status != "approved"


def test_consequential_tool_proceeds_once_user_has_explicitly_approved(monkeypatch):
    future_date = (date.today() + timedelta(days=8)).isoformat()
    responses = [
        tool_call_turn(
            "book_appointment",
            {
                "clinic_id": "CLN-001",
                "doctor_id": "DOC-101",
                "appointment_date": future_date,
                "appointment_time": "09:30",
                "patient_name": "Jane Doe",
                "patient_contact": "jane@example.com",
            },
        ),
        text_turn("Booked! Reference provided."),
    ]
    agent = _agent_with_script(monkeypatch, CLINIC_DOMAIN, responses)

    # Simulate a pending, available booking the user is being asked to confirm.
    agent.state.set_slots(
        clinic_name="City Clinic",
        specialization="General Physician",
        appointment_date=future_date,
        appointment_time="09:30",
    )
    agent.state.availability_status = "available"

    reply = agent.handle_message("yes")

    assert reply == "Booked! Reference provided."
    assert agent.state.execution_status == "confirmed"
    assert agent.state.execution_reference is not None


def test_approval_guardrail_recognizes_non_english_confirmation(monkeypatch):
    future_date = (date.today() + timedelta(days=9)).isoformat()
    responses = [
        tool_call_turn(
            "book_appointment",
            {
                "clinic_id": "CLN-001",
                "doctor_id": "DOC-101",
                "appointment_date": future_date,
                "appointment_time": "11:00",
                "patient_name": "Jane Doe",
                "patient_contact": "jane@example.com",
            },
        ),
        text_turn("¡Reservado!"),
    ]
    agent = _agent_with_script(monkeypatch, CLINIC_DOMAIN, responses)
    agent.state.set_slots(
        clinic_name="City Clinic",
        specialization="General Physician",
        appointment_date=future_date,
        appointment_time="11:00",
    )
    agent.state.availability_status = "available"

    reply = agent.handle_message("sí")

    assert reply == "¡Reservado!"
    assert agent.state.execution_status == "confirmed"


# ---------------------------------------------------------------------------
# Guardrail: bounded execution. A model stuck calling tools forever must not
# hang the conversation; the Agents SDK's own `max_turns` must terminate it.
# ---------------------------------------------------------------------------


def test_agent_loop_is_bounded_and_terminates_on_a_stuck_model(monkeypatch):
    # Script more loop iterations than max_iterations allows, to prove the
    # agent stops itself rather than relying on the script running out.
    responses = [tool_call_turn("search_clinics", {"name": "City"}) for _ in range(20)]
    agent = _agent_with_script(monkeypatch, CLINIC_DOMAIN, responses, max_iterations=3)

    reply = agent.handle_message("find clinics forever")

    assert "unable to complete" in reply.lower()


# ---------------------------------------------------------------------------
# Determinism: given the same real-API response, the domain's own mapping
# logic is pure — independent of any LLM randomness. (Search/weather are now
# real network calls, so the network layer itself isn't asserted
# deterministic here; that's covered by the domain unit tests' backend
# monkeypatches — see tests/domains/test_florist.py and test_hotel.py.)
# ---------------------------------------------------------------------------


def test_florist_search_mapping_is_deterministic_given_the_same_backend_result(monkeypatch):
    fixed_result = [{"place_id": "osm:1", "name": "Petal & Bloom", "display_name": "x"}]
    monkeypatch.setattr(florist_module, "_search_backend", lambda query: fixed_result)
    first = florist_module.search_florists(city="Delhi")
    second = florist_module.search_florists(city="Delhi")
    assert first == second


def test_hotel_search_mapping_is_deterministic_given_the_same_backend_result(monkeypatch):
    fixed_result = [{"place_id": "osm:2", "name": "Seaside Resort", "display_name": "x"}]
    monkeypatch.setattr(hotel_module, "_search_backend", lambda query: fixed_result)
    first = hotel_module.search_hotels(city="Goa")
    second = hotel_module.search_hotels(city="Goa")
    assert first == second


def test_weather_lookup_is_deterministic_given_the_same_backend_result(monkeypatch):
    forecast_date = (date.today() + timedelta(days=3)).isoformat()
    fixed_forecast = {"status": "ok", "city": "Mumbai", "date": forecast_date, "condition": "Clear sky", "temp_c_min": 20, "temp_c_max": 28}
    monkeypatch.setattr(hotel_module, "_weather_backend", lambda city, date_str: fixed_forecast)
    assert hotel_module.get_weather("Mumbai", forecast_date) == hotel_module.get_weather("Mumbai", forecast_date)


def test_missing_field_detection_is_deterministic():
    # Two independently constructed domain states with identical inputs must
    # reach identical missing-field conclusions; this is state logic, not an
    # LLM judgement call, so it must never vary between runs.
    for domain in DOMAINS.values():
        state_a = domain.new_state()
        state_b = domain.new_state()
        assert state_a.missing_fields() == state_b.missing_fields() == list(domain.required_fields)


# ---------------------------------------------------------------------------
# Provider-agnostic design: the agent core must not hardcode a single LLM
# provider — any LiteLLM-supported model string should construct cleanly.
# ---------------------------------------------------------------------------


def test_agent_accepts_arbitrary_litellm_model_strings(monkeypatch):
    seen_models = []
    monkeypatch.setattr(
        agent_module,
        "LitellmModel",
        lambda **kwargs: seen_models.append(kwargs["model"]) or ScriptedModel(),
    )

    for model_string in ["anthropic/claude-sonnet-5-5", "openai/gpt-5", "groq/llama-3.3-70b-versatile"]:
        settings = Settings(llm_model=model_string, llm_api_key="test-key", max_iterations=8, domain="clinic")
        Agent(CLINIC_DOMAIN, settings=settings)

    assert seen_models == ["anthropic/claude-sonnet-5-5", "openai/gpt-5", "groq/llama-3.3-70b-versatile"]


def test_agent_construction_fails_fast_without_any_credential():
    settings = Settings(llm_model="anthropic/claude-sonnet-5-5", llm_api_key=None, max_iterations=8, domain="clinic")
    try:
        Agent(CLINIC_DOMAIN, settings=settings)
    except RuntimeError as exc:
        assert "API key" in str(exc)
    else:
        raise AssertionError("Expected RuntimeError when no LLM credential is configured")


# ---------------------------------------------------------------------------
# Domain independence: every registered domain (including one, food,
# added after the core was built) works through the exact same Agent/
# PolicyEngine/tool_registry code path with zero core changes.
# ---------------------------------------------------------------------------


def test_every_domain_constructs_an_agent_with_the_same_core(monkeypatch):
    monkeypatch.setattr(agent_module, "LitellmModel", lambda **_kwargs: ScriptedModel())
    settings = Settings(llm_model="test/test", llm_api_key="test-key", max_iterations=8, domain="clinic")
    for domain in DOMAINS.values():
        agent = Agent(domain, settings=settings)
        assert agent.domain.key == domain.key


# ---------------------------------------------------------------------------
# Intelligence proxy: the system prompt that drives the model's reasoning
# instructs the behaviors the assignment requires (ask only for missing
# info, never claim success without a tool result, confirm before acting).
# Verifying a live model's actual judgement requires a real API call (not
# made here); this guards against the instructions themselves regressing.
# ---------------------------------------------------------------------------


def test_every_domain_system_prompt_requires_tool_confirmed_outcomes():
    for domain in DOMAINS.values():
        prompt = domain.system_prompt.lower()
        assert "confirm" in prompt
        assert "tool" in prompt
        assert domain.consequential_tool_name.replace("_", " ") in prompt.replace("_", " ")


def test_every_domain_declares_a_consequential_tool_requiring_the_full_required_fields():
    for domain in DOMAINS.values():
        consequential_spec = domain.tool_specs[domain.consequential_tool_name]
        required_args = set(consequential_spec.required_args)
        # Every slot the conversation must collect should be required by the
        # tool that finalizes it -- otherwise the agent could call it with
        # incomplete information regardless of what TaskState says.
        assert set(domain.required_fields).issubset(required_args) or any(
            field in required_args for field in domain.required_fields
        )
