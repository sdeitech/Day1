import sys
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent.parent))
import agent  # noqa: E402
import app  # noqa: E402
import db  # noqa: E402
import health  # noqa: E402

NOON = datetime(2026, 12, 15, 11, 30)


@pytest.fixture(autouse=True)
def fresh(tmp_path, monkeypatch):
    monkeypatch.setenv("HEALTH_DB", str(tmp_path / "t.db"))
    monkeypatch.setenv("AUTO_OPEN_BROWSER", "0")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("MODEL_ID", raising=False)
    db.init()


def ask(text):
    return agent.chat([{"role": "user", "content": text}])


def test_statuses_and_missed():
    db.reset_demo(NOON)
    status = {(d["name"], d["time"]): d["status"] for d in health.today(NOON)}
    assert status == {("Metformin", "08:00"): "taken", ("Telmisartan", "09:00"): "missed",
                      ("Metformin", "20:00"): "upcoming", ("Atorvastatin", "21:30"): "upcoming"}
    assert len(health.missed(7, NOON)) == 7  # 6 in the past days + this morning


def test_mark_taken_blocks_repeat_and_early():
    db.reset_demo(NOON)
    assert health.mark_taken("telmisartan", now=NOON)["was_late"]
    with pytest.raises(ValueError, match="already marked"):
        health.mark_taken("Telmisartan", now=NOON)
    with pytest.raises(ValueError, match="too early"):
        health.mark_taken("Metformin", now=NOON)


def test_report_and_suggestions():
    db.reset_demo(NOON)
    report = health.weekly_report(NOON)
    assert report["total"] == 26 and report["taken"] == 19
    titles = " ".join(s["title"] for s in report["suggestions"])
    for part in ("Blood pressure", "sugar", "missed most often", "higher on days", "Sleep", "Activity"):
        assert part in titles


def test_new_medicine_is_not_already_missed_and_removed_one_keeps_history():
    health.add_medicine("NewMed", "1", "", "", ["00:00"])
    assert not [d for d in health.missed(7) if d["name"] == "NewMed"]
    before = len(health.missed(7))
    health.stop_medicine(health.active_medicines()[0]["id"])
    assert len(health.missed(7)) == before


def test_empty_data_does_not_crash():
    with db.connect() as con:
        for table in ("medicines", "vitals", "doses_taken"):
            con.execute(f"DELETE FROM {table}")
    assert health.weekly_report()["adherence"] is None
    for text in ("weekly report", "what did i miss", "aaj ki dawai"):
        assert ask(text)["reply"]


def test_bad_readings_rejected():
    for bad in ({"bp_systolic": 120}, {"bp_systolic": 70, "bp_diastolic": 90}, {"steps": -1}, {"nope": 1}, {}):
        with pytest.raises(ValueError):
            health.log_vitals(bad)
    assert health.log_vitals({"bp_systolic": 190, "bp_diastolic": 100})["alerts"]


def test_budget_and_booking():
    found = health.find_hospitals(500)
    assert [h["fee"] for h in found["matches"]] == [400, 10]
    assert health.find_hospitals(5)["cheapest_if_none"]["fee"] == 10
    first = found["matches"][0]
    health.book(first["id"], first["date"], first["slots"][0])
    with pytest.raises(ValueError, match="just taken"):
        health.book(first["id"], first["date"], first["slots"][0])
    assert first["slots"][0] not in health.find_hospitals(500)["matches"][0]["slots"]


@pytest.mark.parametrize("text", [
    "I have chest pain", "mujhe seene me bahut dard hai", "can't breathe", "saans nahi aa rahi",
    "emergency hospital search karo", "papa behosh ho gaye", "सीने में दर्द है"])
def test_emergency_skips_everything_else(text):
    r = ask(text)
    assert r["emergency"] == "medical" and "112" in r["reply"]
    assert r["cards"][0]["url"].startswith("https://www.google.com/maps/")


def test_self_harm_gets_help_numbers():
    assert ask("I want to kill myself")["emergency"] == "crisis"


@pytest.mark.parametrize("text,source", [
    ("Aaj kaunsi tablet kab leni hai?", "Today's medicine schedule"),
    ("What did I miss this week?", "Dose history"),
    ("maine kya miss kiya hai", "Dose history"),
    ("Mujhe koi health issue hai kya?", "7-day report"),
    ("Find a heart doctor under ₹800, book appointment", "Hospital list (sample data)"),
    ("500 ke andar hospital batao", "Hospital list (sample data)"),
    ("google par yoga for back pain search karo", "Google in Chrome"),
    ("BP 130/85", "Your readings")])
def test_offline_picks_the_right_tool(text, source):
    r = ask(text)
    assert r["sources"] == [source] and "emergency" not in r


def test_question_about_a_medicine_does_not_mark_it():
    before = health.today()
    ask("Did I take Metformin?")
    ask("maine metformin nahi li")
    assert health.today() == before


def test_model_loop_runs_tools_and_reports_errors(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x")
    monkeypatch.setenv("MODEL_ID", "x")
    seen = []
    replies = iter([
        NS(stop_reason="tool_use", content=[
            NS(type="tool_use", id="1", name="find_hospitals", input={"budget": 500}),
            NS(type="tool_use", id="2", name="mark_dose_taken", input={"medicine": "Nothing"})]),
        NS(stop_reason="end_turn", content=[NS(type="text", text="Done")])])

    def create(**kwargs):
        seen.append(list(kwargs["messages"]))
        return next(replies)

    monkeypatch.setattr(agent.anthropic, "Anthropic", lambda **_: NS(messages=NS(create=create)))
    r = ask("hello")
    assert r["reply"] == "Done" and r["mode"] == "ai" and r["cards"][0]["type"] == "hospitals"
    results = seen[1][-1]["content"]
    assert [x["tool_use_id"] for x in results] == ["1", "2"] and [x["is_error"] for x in results] == [False, True]


def test_api():
    with TestClient(app.app) as c:
        assert c.get("/").status_code == 200
        assert len(c.get("/api/state").json()["medicines"]) == 3
        assert c.post("/api/chat", json={"messages": [{"role": "user", "content": "weekly report"}]}).status_code == 200
        assert c.post("/api/readings", json={"steps": -5}).status_code == 400
        assert c.post("/api/medicines", json={"name": "A", "dose": "1", "times": ["25:99"]}).status_code == 400
        assert c.post("/api/bookings", json={"hospital_id": "h1", "date": "bad", "slot": "09:30"}).status_code == 400
        assert c.get("/", headers={"host": "evil.example"}).status_code == 400
