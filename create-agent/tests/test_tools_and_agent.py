import json
from types import SimpleNamespace

from clinic_agent.agent import ClinicAgent
from clinic_agent.config import Settings
from clinic_agent.safety import screen_for_emergency
from clinic_agent.tools import TOOLS, SessionState, ToolBox
from clinic_agent.audit import AuditLog


def make_toolbox(service, approve=True):
    calls = []

    def confirm(title, details):
        calls.append(title)
        return approve
    return ToolBox(service, SessionState("t1"), confirm, AuditLog(None)), calls


def test_tool_schemas_are_strict():
    for t in TOOLS:
        assert t["strict"] is True
        assert t["input_schema"]["additionalProperties"] is False


def test_write_requires_identified_patient(service):
    tb, _ = make_toolbox(service)
    out, err = tb.execute("book_appointment", {"doctor_id": 1, "start_time": "2027-01-04 10:00", "reason": "x y z"})
    assert err and "not identified" in out


def test_declined_confirmation_changes_nothing(service, patient_id):
    tb, calls = make_toolbox(service, approve=False)
    tb.session.patient_id = patient_id
    out, err = tb.execute("book_appointment",
                          {"doctor_id": 1, "start_time": "2027-01-04 10:00", "reason": "Fever"})
    assert not err and json.loads(out)["status"] == "not_confirmed"
    assert calls == ["Book appointment"]
    assert service.list_appointments(patient_id) == []


def test_full_flow_via_tools(service, patient_id):
    tb, _ = make_toolbox(service)
    out, err = tb.execute("verify_patient", {"phone": "9876543210", "date_of_birth": "1990-05-17"})
    assert err  # phone stored with country code; different number -> no match
    out, err = tb.execute("verify_patient", {"phone": "+919876543210", "date_of_birth": "1990-05-17"})
    assert not err and json.loads(out)["first_name"] == "Asha"
    out, err = tb.execute("book_appointment", {"doctor_id": 1, "start_time": "2027-01-04 10:00", "reason": "Fever"})
    appt = json.loads(out)["appointment_id"]
    out, _ = tb.execute("list_my_appointments", {})
    assert json.loads(out)["appointments"][0]["appointment_id"] == appt
    out, err = tb.execute("cancel_appointment", {"appointment_id": appt})
    assert not err and json.loads(out)["status"] == "cancelled"


def test_verification_lockout(service, patient_id):
    tb, _ = make_toolbox(service)
    for _ in range(3):
        tb.execute("verify_patient", {"phone": "+919876543210", "date_of_birth": "1999-01-01"})
    out, err = tb.execute("verify_patient", {"phone": "+919876543210", "date_of_birth": "1990-05-17"})
    assert err and "Too many" in out


def test_unknown_tool_and_bad_args(service):
    tb, _ = make_toolbox(service)
    assert tb.execute("drop_tables", {})[1]
    assert tb.execute("list_doctors", {"bogus": 1})[1]


def test_emergency_screen():
    s = Settings()
    assert screen_for_emergency("I have chest pain since morning", s)
    assert screen_for_emergency("my son can't breathe properly", s)
    assert screen_for_emergency("I want a skin checkup", s) is None


# ---------------------------------------------------------------- agent loop with a fake client
def _block(**kw):
    return SimpleNamespace(**kw)


class FakeClient:
    """Returns scripted responses; records requests."""

    def __init__(self, responses):
        self.responses = list(responses)
        self.requests = []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        self.requests.append({**kwargs, "messages": list(kwargs["messages"])})  # snapshot
        return self.responses.pop(0)


def test_agent_loop_runs_tools_and_returns_text(service):
    fake = FakeClient([
        SimpleNamespace(stop_reason="tool_use", usage=None, content=[
            _block(type="tool_use", id="tu_1", name="list_doctors", input={"specialty": "Pediatrics"})]),
        SimpleNamespace(stop_reason="end_turn", usage=None, content=[
            _block(type="text", text="Dr. Priya Nair is our pediatrician.")]),
    ])
    agent = ClinicAgent(service, lambda t, d: True, client=fake, settings=Settings())
    reply = agent.respond("Who is the child doctor?")
    assert "Priya Nair" in reply
    tool_result = fake.requests[1]["messages"][-1]["content"][0]
    assert tool_result["tool_use_id"] == "tu_1" and not tool_result["is_error"]
    assert fake.requests[0]["model"] == "claude-opus-5-5"


def test_agent_refusal_rolls_back_history(service):
    fake = FakeClient([SimpleNamespace(stop_reason="refusal", usage=None, content=[])])
    agent = ClinicAgent(service, lambda t, d: True, client=fake, settings=Settings())
    reply = agent.respond("something odd")
    assert "can't help" in reply and agent.messages == []


def test_agent_prepends_emergency_notice(service):
    fake = FakeClient([SimpleNamespace(stop_reason="end_turn", usage=None, content=[
        _block(type="text", text="Please call emergency services now.")])])
    agent = ClinicAgent(service, lambda t, d: True, client=fake, settings=Settings())
    assert agent.respond("I have severe chest pain").startswith("IMPORTANT")
