from datetime import date, timedelta

import pytest

from agent import ConversationAgent
from database import AppointmentDatabase


@pytest.fixture
def database(tmp_path):
    return AppointmentDatabase(str(tmp_path / "appointments.sqlite"))


@pytest.fixture
def agent(database, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    return ConversationAgent(database)


@pytest.fixture
def future_date():
    return (date.today() + timedelta(days=14)).isoformat()


@pytest.fixture
def complete_details(future_date):
    return {
        "patient_name": "Jordan Lee",
        "phone": "+1 (415) 555-0198",
        "location": "San Francisco",
        "specialty": "Cardiology",
        "appointment_date": future_date,
        "preferred_time": "09:30",
    }


def fill_conversation(agent, conversation_id, details):
    for field in (
        "patient_name",
        "phone",
        "location",
        "specialty",
        "appointment_date",
        "preferred_time",
    ):
        response = agent.process(
            conversation_id,
            f"{field}: {details[field]}",
        )
    return response
