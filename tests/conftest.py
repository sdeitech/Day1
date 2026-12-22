from __future__ import annotations

from datetime import date, timedelta

import pytest
from django.utils import timezone

from agent.config import AgentConfig
from agent.orchestrator import BookingAgent
from agent.state import ConversationState
from backend.bookings.services import faults
from helpers.fake_llm import ScriptedLLM
from tools.registry import build_default_registry


@pytest.fixture(autouse=True)
def _reset_faults(monkeypatch):
    monkeypatch.setenv("MOCK_API_FAILURE_RATE", "0")
    monkeypatch.setenv("MOCK_API_LATENCY_MS", "0")
    faults.reset()
    yield
    faults.reset()


@pytest.fixture
def sleeps():
    return []


@pytest.fixture
def registry(sleeps):
    return build_default_registry(retry_attempts=2, backoff_seconds=0.01, sleep=sleeps.append)


@pytest.fixture
def config():
    return AgentConfig(max_iterations=6, max_tool_calls=8)


@pytest.fixture
def llm():
    return ScriptedLLM()


@pytest.fixture
def agent(llm, registry, config):
    return BookingAgent(llm=llm, registry=registry, config=config)


@pytest.fixture
def state():
    return ConversationState(session_id="test-session")


def next_weekday(weekdays: set[int], *, start_offset: int = 1) -> date:
    """Next date (from tomorrow) whose ISO weekday is in ``weekdays``."""
    d = timezone.localdate() + timedelta(days=start_offset)
    while d.isoweekday() not in weekdays:
        d += timedelta(days=1)
    return d


DERMATOLOGIST_ID = 2  # Dr. Vikram Shah, Mon/Wed/Fri 10:00-16:00 (seed data)


@pytest.fixture
def derm_day() -> date:
    return next_weekday({1, 3, 5})
