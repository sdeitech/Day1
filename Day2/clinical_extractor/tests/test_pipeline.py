import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from extractor import ACCEPTED, REJECTED, run
from extractor.gate import check_input
from extractor.grounding import check_field, date_grounded, number_in, sex_grounded
from extractor.llm import ClaudeExtractor, MalformedOutputError
from tests import fakes

SAMPLES = Path(__file__).resolve().parent.parent / "samples"


def sample(name: str) -> str:
    return (SAMPLES / name).read_text()


# ---------------- gate ----------------
def test_gate_rejects_empty_short_and_garbled():
    assert check_input("") == ["input is empty"]
    assert check_input("   \n") == ["input is empty"]
    assert any("too short" in r for r in check_input("Doctor: hi. Patient: hello."))
    assert any("garbled" in r for r in check_input(sample("conv_garbled.txt")))
    assert check_input(sample("conv_complete.txt")) == []


# ---------------- grounding ----------------
def test_number_words_and_digits():
    assert number_in("I am forty-six years old", 46)
    assert number_in("I am 46", 46)
    assert not number_in("born in 1979", 47)


def test_sex_requires_explicit_word():
    assert sex_grounded("male", "Yes, male")
    assert not sex_grounded("male", "Good afternoon, Mr. Mehta")
    assert not sex_grounded("female", "she said")


def test_date_requires_day_month_year():
    assert date_grounded("2026-12-28", "on 28 December 2026")
    assert date_grounded("2026-12-28", "on the 28th of Dec, 2026")
    assert not date_grounded("2026-12-28", "on 28 December")       # assumed year
    assert not date_grounded("2026-12-28", "come back in two weeks")


def test_fabricated_evidence_is_caught():
    t = "Patient: My name is Asha."
    assert check_field("patient_name", "Asha", "My name is Asha", t) is None
    assert "not found" in check_field("patient_name", "Asha", "Name: Asha Rao", t)
    assert "does not appear" in check_field("patient_name", "Asha Rao", "My name is Asha", t)


def test_evidence_may_span_speaker_turns():
    t = "Doctor: What brings you in?\nPatient: Chest pain.\nDoctor: Since when?"
    assert check_field("chief_complaint", "chest pain", "What brings you in?\nChest pain.", t) is None
    assert check_field("chief_complaint", "chest pain", "What brings you in? Chest pain", t) is None
    assert check_field("chief_complaint", "back pain", "What brings you in? Back pain", t) is not None


# ---------------- pipeline ----------------
def test_complete_conversation_is_accepted():
    res = run(fakes.FakeExtractor(fakes.COMPLETE), text=sample("conv_complete.txt"))
    assert res["status"] == ACCEPTED, res["reasons"]
    rec = res["record"]
    assert rec["patient_name"] == "Ravi Kumar Sharma"
    assert rec["age"] == 52 and rec["sex"] == "male"
    assert rec["vitals"] == {"bp_systolic": 150, "bp_diastolic": 95}
    assert [(m["name"], m["action"]) for m in rec["medications"]] == [
        ("Metformin", "continue"), ("Ibuprofen", "stop"), ("Amlodipine", "start")]
    assert rec["follow_up_date"] == "2026-12-28"
    assert len(rec["investigations"]) == 3
    assert res["flags"] == []
    age = res["provenance"]["age"]
    assert age["status"] == "extracted" and age["evidence"] == "I'm 52 years old"
    a, b = age["span"]
    assert sample("conv_complete.txt")[a:b] == "I'm 52 years old"
    assert [s["step"] for s in res["trace"]] == ["input", "input_gate", "llm_extraction", "clinical_check",
                                                 "grounding", "provenance_policy", "schema_validation", "decision"]
    json.dumps(res)  # output is JSON-serializable


def test_missing_mandatory_fields_rejected():
    res = run(fakes.FakeExtractor(fakes.MISSING_FIELDS), text=sample("conv_missing_fields.txt"))
    assert res["status"] == REJECTED
    reasons = " | ".join(res["reasons"])
    for name in ["patient_id", "age", "sex"]:
        assert f"'{name}' is missing" in reasons
    assert "medications[0].dose" in reasons and "medications[0].frequency" in reasons
    # inferred values never reach the record, but are kept as flags for audit
    assert res["record"]["follow_up_date"] is None
    assert any(fl["field"] == "follow_up_date" and fl["candidate"] == "next week" for fl in res["flags"])


def test_inferred_values_are_downgraded_and_never_stored():
    res = run(fakes.FakeExtractor(fakes.TRAP_MISBEHAVING), text=sample("conv_inference_trap.txt"))
    assert res["status"] == REJECTED
    rec, prov = res["record"], res["provenance"]
    for name in ["age", "sex", "duration", "diagnosis", "follow_up_date"]:
        assert rec[name] is None, name
        assert prov[name]["status"] == "inferred", name
    assert rec["patient_name"] == "Suresh Mehta" and rec["patient_id"] == "P-7731"
    med = rec["medications"][0]
    assert med["name"] is None and med["dose"] is None   # invented drug + dose rejected
    assert rec["investigations"] == ["knee X-ray"]
    reasons = " | ".join(res["reasons"])
    assert "'age' is inferred" in reasons and "'sex' is inferred" in reasons
    flagged = {fl["field"] for fl in res["flags"]}
    assert {"age", "sex", "duration", "diagnosis", "follow_up_date"} <= flagged


def test_non_clinical_text_rejected():
    res = run(fakes.FakeExtractor(fakes.NOT_CLINICAL), text=sample("conv_malformed.txt"))
    assert res["status"] == REJECTED
    assert "not a clinical conversation" in res["reasons"][0]
    assert res["record"] is None


def test_garbled_input_rejected_without_llm_call():
    fx = fakes.FakeExtractor(fakes.COMPLETE)
    res = run(fx, text=sample("conv_garbled.txt"))
    assert res["status"] == REJECTED and fx.calls == 0
    assert res["reasons"][0].startswith("malformed input")


def test_malformed_model_output_rejected():
    res = run(fakes.malformed(), text=sample("conv_complete.txt"))
    assert res["status"] == REJECTED
    assert res["reasons"][0].startswith("malformed model output")


def test_schema_validation_catches_impossible_vitals():
    bad = json.loads(json.dumps(fakes.COMPLETE))
    text = sample("conv_complete.txt").replace("150 over 95", "95 over 150")
    bad["bp_systolic"] = fakes.f("95", "extracted", "it's 95 over 150")
    bad["bp_diastolic"] = fakes.f("150", "extracted", "it's 95 over 150")
    res = run(fakes.FakeExtractor(bad), text=text)
    assert res["status"] == REJECTED
    assert any("bp_systolic must be greater" in r for r in res["reasons"])


def test_audio_missing_file_rejected():
    res = run(fakes.FakeExtractor(fakes.COMPLETE), audio="/nonexistent/visit.wav")
    assert res["status"] == REJECTED and "transcription failed" in res["reasons"][0]


# ---------------- LLM wrapper (no network) ----------------
class _FakeMessages:
    def __init__(self, outputs):
        self.outputs, self.kwargs = list(outputs), []

    def create(self, **kwargs):
        self.kwargs.append(kwargs)
        text = self.outputs.pop(0)
        return SimpleNamespace(stop_reason="end_turn", stop_details=None,
                               content=[SimpleNamespace(type="text", text=text)])


def _client(outputs):
    msgs = _FakeMessages(outputs)
    return SimpleNamespace(beta=SimpleNamespace(messages=msgs)), msgs


def test_llm_retries_once_then_succeeds():
    client, msgs = _client(["{not json", json.dumps(fakes.COMPLETE)])
    out = ClaudeExtractor(client=client).extract("transcript")
    assert out.patient_name.value == "Ravi Kumar Sharma"
    assert len(msgs.kwargs) == 2
    req = msgs.kwargs[0]
    assert req["output_config"]["format"]["type"] == "json_schema"
    assert "<transcript>" in req["messages"][0]["content"]


def test_llm_gives_up_after_two_bad_outputs():
    client, _ = _client(["{bad", json.dumps({"patient_name": "x"})])
    with pytest.raises(MalformedOutputError):
        ClaudeExtractor(client=client).extract("transcript")


# ---------------- Groq backend (HTTP mocked) ----------------
import io
import urllib.error

from extractor import llm as llm_mod


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_groq_request_shape_and_parse(monkeypatch):
    sent = {}

    def fake_urlopen(req, timeout):
        sent["url"], sent["headers"], sent["body"] = req.full_url, dict(req.headers), json.loads(req.data)
        content = json.dumps(fakes.COMPLETE)
        return _Resp(json.dumps({"choices": [{"finish_reason": "stop",
                                               "message": {"content": content}}]}).encode())

    monkeypatch.setattr(llm_mod.urllib.request, "urlopen", fake_urlopen)
    ex = llm_mod.GroqExtractor(api_key="test-key")
    res = run(ex, text=sample("conv_complete.txt"))
    assert res["status"] == ACCEPTED, res["reasons"]
    assert res["meta"]["model"] == "groq:openai/gpt-oss-120b"
    body = sent["body"]
    assert sent["url"].endswith("/openai/v1/chat/completions")
    assert sent["headers"]["Authorization"] == "Bearer test-key"
    assert body["response_format"]["type"] == "json_schema"
    assert body["response_format"]["json_schema"]["strict"] is True
    assert "$ref" not in json.dumps(body["response_format"])


def test_groq_missing_key(monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    with pytest.raises(llm_mod.BackendUnavailableError, match="GROQ_API_KEY"):
        llm_mod.GroqExtractor()


def test_groq_bad_key(monkeypatch):
    def fake_urlopen(req, timeout):
        raise urllib.error.HTTPError(req.full_url, 401, "Unauthorized", {}, io.BytesIO(b"{}"))

    monkeypatch.setattr(llm_mod.urllib.request, "urlopen", fake_urlopen)
    with pytest.raises(llm_mod.BackendUnavailableError, match="rejected the API key"):
        llm_mod.GroqExtractor(api_key="bad").extract("x")


def test_groq_waits_and_retries_on_rate_limit(monkeypatch):
    calls, waits = [], []

    def fake_urlopen(req, timeout):
        calls.append(1)
        if len(calls) == 1:
            raise urllib.error.HTTPError(req.full_url, 429, "Too Many Requests",
                                         {"retry-after": "7"}, io.BytesIO(b"{}"))
        return _Resp(json.dumps({"choices": [{"finish_reason": "stop",
                                               "message": {"content": json.dumps(fakes.COMPLETE)}}]}).encode())

    monkeypatch.setattr(llm_mod.urllib.request, "urlopen", fake_urlopen)
    out = llm_mod.GroqExtractor(api_key="k", sleep=waits.append).extract("x")
    assert out.patient_id.value == "MRN-48213"
    assert len(calls) == 2 and waits == [8.0]


def test_find_span_maps_back_to_original_text():
    from extractor.grounding import find_span
    t = "Doctor: What brings you in?\nPatient: Chest pain, since the 3rd."
    a, b = find_span("What brings you in? Chest pain", t)
    assert t[a:b] == "What brings you in?\nPatient: Chest pain"
    a, b = find_span("since the 3 .", t)
    assert t[a:b] == "since the 3rd"
    assert find_span("not in there", t) is None


def test_trace_stops_at_gate_for_garbled_input():
    res = run(fakes.FakeExtractor(fakes.COMPLETE), text=sample("conv_garbled.txt"))
    assert [(s["step"], s["status"]) for s in res["trace"]] == [
        ("input", "pass"), ("input_gate", "fail"), ("decision", "fail")]
