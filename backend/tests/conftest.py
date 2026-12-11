import os

# Point at a separate test database BEFORE the app is imported.
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "postgresql://clinic:clinic@localhost:5433/clinic_test"
)

import pytest
from fastapi.testclient import TestClient

from app.agent.triage import TriageResult
from app.db import Base, engine


def fake_triage(messages):
    """Stand-in for the LLM: vague first message -> follow-up question; otherwise pick a specialty."""
    text = " ".join(str(m.content) for m in messages if m.type == "human").lower()
    if "skin" in text or "rash" in text:
        return TriageResult(ready=True, specialties=["Dermatologist"], symptoms_summary="Skin rash", reply="Let me find a dermatologist.")
    return TriageResult(ready=False, reply="Could you describe your symptoms a bit more?")


@pytest.fixture()
def client(monkeypatch):
    import app.agent.graph as graph_mod
    monkeypatch.setattr(graph_mod, "run_triage", fake_triage)
    Base.metadata.drop_all(engine)
    from app.main import app
    with TestClient(app) as c:
        yield c
