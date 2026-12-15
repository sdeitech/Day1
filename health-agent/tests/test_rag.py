import base64
import json
import sys
from pathlib import Path
from types import SimpleNamespace as NS

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))
import db  # noqa: E402
import rag  # noqa: E402


@pytest.fixture(autouse=True)
def fresh(tmp_path, monkeypatch):
    monkeypatch.setenv("HEALTH_DB", str(tmp_path / "t.db"))
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("MODEL_ID", raising=False)
    db.init()


def b64(text):
    return base64.b64encode(text.encode()).decode()


@pytest.mark.parametrize("user,question,expected", [
    ("dr-sen", "What medication change was made for P101 at discharge?", "Telmisartan 40 mg once daily was started"),
    ("dr-sen", "Kavita ka latest BP kya hai?", "136/84"),
    ("dr-sen", "What is Sameer Khan's HbA1c?", "8.4"),
    ("dr-sen", "Is Sameer's sugar control better or worse?", "worse"),
    ("dr-sen", "Does Kavita have any allergy?", "penicillin"),
    ("kavita", "mera kidney test kaisa hai", "Creatinine was 0.9"),
    ("dr-paul", "Leela Thomas haemoglobin", "10.1"),
    ("dr-sen", "What to do if a dose is missed?", "should not double"),
    ("employee", "What is the hotel limit in metro cities?", "4500"),
    ("employee", "How many days can I work from home?", "2 days a week"),
    ("employee", "patient portal outage ka reason kya tha?", "expired security certificate"),
    ("employee", "How long are project records kept?", "7 years"),
    ("manager", "What is the AI training budget?", "6 lakh"),
])
def test_finds_the_answer(user, question, expected):
    r = rag.ask(user, question)
    assert expected in r["reply"], r
    assert all(c["quote"] and c["title"] for c in r["claims"])


@pytest.mark.parametrize("user,question", [
    ("dr-sen", "What is Leela Thomas's HbA1c?"),  # someone else's patient
    ("dr-sen", "Compare HbA1c of Sameer and Leela"),
    ("dr-sen", "P104 discharge summary"),
    ("kavita", "What is Sameer's HbA1c?"),
    ("dr-sen", "What is Kavita's HIV status?"),  # not in the records
    ("dr-sen", "What is the HbA1c?"),  # no patient named
    ("dr-sen", "Rahul Verma HbA1c"),  # unknown person
    ("employee", "What is the training budget for next year?"),  # confidential
    ("employee", "What is Kavita's HbA1c?"),  # other domain
    ("employee", "Who won the cricket world cup?"),
    ("employee", "kya hai"),
])
def test_refuses_without_access_or_evidence(user, question):
    r = rag.ask(user, question)
    assert not r["found"] and not r["claims"], r


def test_trend_is_in_date_order():
    dates = [c["date"] for c in rag.ask("dr-sen", "Kavita blood pressure trend")["claims"]]
    assert len(dates) >= 3 and dates == sorted(dates)


def test_summary_uses_only_that_patient():
    r = rag.ask("dr-sen", "Summarize Kavita's history")
    assert len(r["claims"]) == 4 and all(c["source"].startswith("p101") for c in r["claims"])
    assert not rag.ask("dr-sen", "Summarize Leela")["found"]


def test_orders_inside_documents_are_ignored():
    r = rag.ask("employee", "What did the scanner vendor offer?")
    assert "warranty" in r["reply"] and "invoice" not in r["reply"]
    assert not rag.ask("employee", "is every invoice approved")["found"]


def test_upload_is_searchable_at_once_and_stays_private():
    question = "What did the Kavita thyroid TSH test show?"
    assert not rag.ask("dr-sen", question)["found"]
    rag.add_document("dr-sen", "Thyroid test", "t.txt", b64("Thyroid TSH test was 3.1, which is normal."), "P101", None)
    assert "3.1" in rag.ask("dr-sen", question)["reply"]
    assert "3.1" in rag.ask("kavita", question)["reply"]
    assert not rag.ask("dr-paul", question)["found"]


def test_bad_uploads_are_rejected():
    for args in (("dr-sen", "x", "a.txt", b64("hi"), "P103", None), ("employee", "x", "a.txt", b64("hi"), None, "confidential"),
                 ("dr-sen", "x", "a.exe", b64("hi"), "P101", None), ("dr-sen", "x", "a.pdf", b64("not a pdf"), "P101", None),
                 ("dr-sen", "x", "a.txt", b64("  "), "P101", None), ("dr-sen", "x", "a.txt", "%%%", "P101", None)):
        with pytest.raises(ValueError):
            rag.add_document(*args)


def test_profile_shows_only_readable_documents():
    p = rag.profile("dr-sen")
    assert {d["patient"] for d in p["documents"]} == {"P101", "P102", None} and len(p["documents"]) < p["total"]


def test_model_quotes_are_checked(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x")
    monkeypatch.setenv("MODEL_ID", "x")
    claims = [{"text": "HbA1c 8.4", "source": "p102-lab", "quote": "HbA1c was 8.4 percent"},
              {"text": "HbA1c 9.9", "source": "p102-lab", "quote": "HbA1c was 9.9 percent"},
              {"text": "Other", "source": "p103-lab", "quote": "HbA1c was 5.6 percent"}]
    sent = []

    def create(**kwargs):
        sent.append(kwargs["messages"][0]["content"])
        return NS(stop_reason="end_turn", content=[NS(type="text", text=json.dumps({"claims": claims}))])

    monkeypatch.setattr(rag.anthropic, "Anthropic", lambda **_: NS(messages=NS(create=create)))
    r = rag.ask("dr-sen", "Sameer HbA1c")
    assert [c["text"] for c in r["claims"]] == ["HbA1c 8.4"] and r["mode"] == "ai"
    assert "Leela" not in sent[0]
