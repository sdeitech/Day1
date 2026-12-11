"""Runs the real ADK agent against a scripted stand-in for Gemini, so no API calls are made.

Checks the tools the model is offered, the approval step before a booking, and the model settings.
"""

import asyncio
import re
from datetime import datetime

import pytest
from google.adk.models import BaseLlm, LlmResponse
from google.adk.models.google_llm import Gemini
from google.adk.runners import InMemoryRunner
from google.genai import types
from pydantic import Field

from assistant.agent import DEFAULT_MODEL, build_agent
from assistant.tools import booking
from assistant.tools.cinema import Cinema
from assistant.tools.ratings import FiveStarRule, SampleRatings

HOLD_ID = re.compile(r"H-[0-9A-F]{8}")


class ScriptedModel(BaseLlm):
    """Answers each model call with the next scripted reply and records what it was sent."""

    model: str = "scripted"
    script: list = Field(default_factory=list)
    sent: list[list[types.Content]] = Field(default_factory=list)
    configs: list[types.GenerateContentConfig] = Field(default_factory=list)

    async def generate_content_async(self, llm_request, stream=False):
        self.sent.append([c.model_copy(deep=True) for c in llm_request.contents])
        self.configs.append(llm_request.config.model_copy(deep=True))
        yield LlmResponse(content=self.script[len(self.sent) - 1](llm_request.contents))


def reply(*parts: types.Part) -> types.Content:
    return types.Content(role="model", parts=list(parts))


def call(name: str, **args) -> types.Part:
    return types.Part(function_call=types.FunctionCall(name=name, args=args))


def last_tool_result(contents: list[types.Content]) -> dict:
    return next(p.function_response.response for p in reversed(contents[-1].parts) if p.function_response)


@pytest.fixture
def cinema():
    c = Cinema(now=lambda: datetime(2026, 12, 11, 9, 0))
    booking.configure(cinema=c, ratings=SampleRatings(FiveStarRule()))
    yield c
    booking.configure()


def booking_script(cinema: Cinema, final_text: str) -> list:
    show = cinema.search_showtimes(title_query="Godfather", party_size=2)[0]
    seats = [s["id"] for s in cinema.seat_map(show["showtime_id"]) if s["status"] == "available"][:2]

    def held_id(contents: list[types.Content]) -> str:
        return HOLD_ID.search(contents[-1].model_dump_json()).group(0)

    return [
        lambda contents: reply(call("hold_seats", showtime_id=show["showtime_id"], seat_ids=seats)),
        lambda contents: reply(
            types.Part(text="I found two seats for The Godfather."),
            call("confirm_booking", hold_id=held_id(contents)),
        ),
        lambda contents: reply(types.Part(text=final_text)),
        lambda contents: reply(types.Part(text="You're welcome.")),
    ]


async def run_booking(model: ScriptedModel, approve: bool):
    runner = InMemoryRunner(agent=build_agent(model), app_name="assistant")
    session = await runner.session_service.create_session(app_name="assistant", user_id="me")

    async def turn(message: types.Content) -> list:
        return [e async for e in runner.run_async(user_id="me", session_id=session.id, new_message=message)]

    first = await turn(types.Content(role="user", parts=[types.Part(text="Book 2 seats for The Godfather")]))
    approval_requests = [
        fc for e in first for fc in e.get_function_calls() if fc.name == "adk_request_confirmation"
    ]
    calls_before_answer = len(model.sent)

    answer = types.Part(function_response=types.FunctionResponse(
        name="adk_request_confirmation", id=approval_requests[0].id, response={"confirmed": approve},
    ))
    second = await turn(types.Content(role="user", parts=[answer]))
    third = await turn(types.Content(role="user", parts=[types.Part(text="Thanks!")]))
    return approval_requests, calls_before_answer, first + second + third


def test_booking_waits_for_approval_then_books(cinema):
    model = ScriptedModel()
    model.script = booking_script(cinema, "Booked!")
    approvals, calls_before_answer, events = asyncio.run(run_booking(model, approve=True))

    # The agent paused for approval right after the model asked to book, without another model call.
    assert len(approvals) == 1 and calls_before_answer == 2
    hint = approvals[0].args["toolConfirmation"]["hint"]
    assert "The Godfather" in hint and "total $" in hint

    assert len(cinema._state["bookings"]) == 1 and cinema._state["holds"] == []
    result = last_tool_result(model.sent[2])
    assert result["booked"] is True and result["booking"]["reference"].startswith("BK-")
    assert any(p.text == "Booked!" for e in events if e.content for p in e.content.parts or [])
    assert len(model.sent) == 4  # the follow-up turn works normally


def test_declining_releases_the_hold(cinema):
    model = ScriptedModel()
    model.script = booking_script(cinema, "OK, nothing booked.")
    asyncio.run(run_booking(model, approve=False))

    assert cinema._state["bookings"] == [] and cinema._state["holds"] == []
    assert last_tool_result(model.sent[2])["declined"] is True


def test_model_gets_the_tools_but_never_the_waiting_placeholder(cinema):
    model = ScriptedModel()
    model.script = booking_script(cinema, "Booked!")
    asyncio.run(run_booking(model, approve=True))

    declarations = {fd.name: fd for tool in model.configs[0].tools for fd in tool.function_declarations}
    assert set(declarations) == {
        "get_current_time", "get_weather", "search_showtimes", "get_movie_rating",
        "get_seat_map", "hold_seats", "confirm_booking", "release_hold",
    }
    assert "tool_context" not in declarations["confirm_booking"].model_dump_json()
    for contents in model.sent:
        assert all("Waiting for the user" not in c.model_dump_json() for c in contents)


def test_uses_a_free_tier_gemini_model_and_retries_when_rate_limited(monkeypatch):
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)  # building the agent needs no key
    model = build_agent().model
    assert isinstance(model, Gemini) and model.model == DEFAULT_MODEL == "gemini-3.8-flash"
    assert model.retry_options.attempts == 5

    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.6-flash")
    assert build_agent().model.model == "gemini-3.6-flash"
