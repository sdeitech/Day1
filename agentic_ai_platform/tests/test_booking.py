from .conftest import ir, tomorrow


def _restaurant_to_confirmation(chat, fake_llm):
    fake_llm.queue(ir("restaurant_booking"))
    r = chat("I want to book a restaurant.")
    assert "city" in r["response"].lower()
    cid = r["conversation_id"]

    fake_llm.queue(ir("restaurant_booking", cont=True, city="Chandigarh"))
    r = chat("Chandigarh", cid)
    assert "date" in r["response"].lower()

    fake_llm.queue(ir("restaurant_booking", cont=True, date=tomorrow(), party_size="2"))
    r = chat("tomorrow, two people", cid)
    assert r["response"] == "What time would you prefer?"  # didn't re-ask city/date/party size

    fake_llm.queue(ir("restaurant_booking", cont=True, time="19:00"))
    r = chat("7pm", cid)
    assert r["execution_status"] == "clarification_required" and r["options"]
    assert "sandbox" in r["response"].lower()
    first = r["options"][0]

    fake_llm.queue(ir("restaurant_booking", cont=True, sel=first["option_id"]))
    r = chat("the first one", cid)
    assert "name" in r["response"].lower()

    fake_llm.queue(ir("restaurant_booking", cont=True, contact_name="Amit"))
    r = chat("Amit", cid)
    assert r["execution_status"] == "confirmation_required" and r["requires_confirmation"]
    assert first["name"] in r["response"]
    return cid, r["task_id"]


def test_restaurant_full_flow_confirm_in_chat(chat, fake_llm):
    cid, task_id = _restaurant_to_confirmation(chat, fake_llm)
    r = chat("yes", cid)
    assert r["execution_status"] == "completed"
    assert r["data"]["confirmation_id"].startswith("SBX-") and r["data"]["verified"] is True
    assert "sandbox" in r["response"].lower()


def test_llm_saying_confirm_is_not_enough(chat, fake_llm):
    cid, _ = _restaurant_to_confirmation(chat, fake_llm)
    fake_llm.queue(ir("restaurant_booking", cont=True, dec="confirm"))
    r = chat("sounds lovely, I think that works for me", cid)
    assert r["execution_status"] == "confirmation_required"


def test_execute_endpoint_is_idempotent(client, chat, fake_llm):
    cid, task_id = _restaurant_to_confirmation(chat, fake_llm)
    body = {"conversation_id": cid, "task_id": task_id, "user_id": "user_1", "confirm": True}
    a = client.post("/api/v1/agent/execute", json=body).get_json()
    b = client.post("/api/v1/agent/execute", json=body).get_json()
    assert a["execution_status"] == b["execution_status"] == "completed"
    assert a["data"]["confirmation_id"] == b["data"]["confirmation_id"]
    status = client.get(f"/api/v1/agent/status/{task_id}?user_id=user_1").get_json()
    assert status["task"]["status"] == "completed"
    book_calls = [t for t in client.application.extensions["agent"].memory.get_task(task_id, "user_1").tool_results
                  if t["tool"] == "restaurant_book"]
    assert len(book_calls) == 1


def test_other_user_cannot_execute(client, chat, fake_llm):
    cid, task_id = _restaurant_to_confirmation(chat, fake_llm)
    r = client.post("/api/v1/agent/execute", json={"conversation_id": cid, "task_id": task_id, "user_id": "mallory", "confirm": True})
    assert r.status_code == 404


def test_decline_cancels(chat, fake_llm):
    cid, _ = _restaurant_to_confirmation(chat, fake_llm)
    r = chat("no", cid)
    assert r["execution_status"] == "cancelled"


def test_execute_before_confirmation_stage_refused(client, chat, fake_llm):
    fake_llm.queue(ir("restaurant_booking", city="Chandigarh"))
    r = chat("book a table in Chandigarh")
    out = client.post("/api/v1/agent/execute", json={"conversation_id": r["conversation_id"], "task_id": r["task_id"],
                                                     "user_id": "user_1", "confirm": True}).get_json()
    assert out["execution_status"] == "failed"
    status = client.get(f"/api/v1/agent/status/{r['task_id']}?user_id=user_1").get_json()
    assert status["task"]["status"] == "clarification_required"


def test_side_question_keeps_booking_resumable(chat, fake_llm):
    fake_llm.queue(ir("restaurant_booking", city="Chandigarh"))
    r = chat("book a table in Chandigarh")
    cid, task_id = r["conversation_id"], r["task_id"]

    fake_llm.queue(ir("weather_information", location="Chandigarh"))
    fake_llm.text = "Sunny."
    r = chat("btw what's the weather there?", cid)
    assert r["tool_used"] == "weather_current"
    assert "continue with a restaurant table" in r["response"]

    fake_llm.queue(ir("restaurant_booking", cont=True, date=tomorrow()))
    r = chat("tomorrow", cid)
    assert r["task_id"] == task_id and r["response"] == "What time would you prefer?"


def test_ambiguous_booking_upgrades_and_keeps_date(client, chat, fake_llm):
    fake_llm.queue(ir("booking_unspecified", date=tomorrow()))
    r = chat("I want to make a booking for tomorrow")
    cid = r["conversation_id"]
    fake_llm.queue(ir("restaurant_booking", city="Chandigarh"))
    r = chat("a restaurant in Chandigarh", cid)
    assert r["response"] == "What time would you prefer?"  # date carried over from the first message
    task = client.get(f"/api/v1/agent/status/{r['task_id']}?user_id=user_1").get_json()["task"]
    assert task["intent"] == "restaurant_booking" and task["category"] == "booking"


def test_clinic_flow(chat, fake_llm):
    fake_llm.queue(ir("clinic_appointment", specialty="dermatologist", city="Chandigarh", date=tomorrow()))
    r = chat("I need a dermatologist in Chandigarh tomorrow")
    cid = r["conversation_id"]
    assert r["options"], r
    fake_llm.queue(ir("clinic_appointment", cont=True))
    r = chat("1", cid)
    assert "patient" in r["response"].lower()
    fake_llm.queue(ir("clinic_appointment", cont=True, patient_name="Amit Kumar"))
    r = chat("Amit Kumar", cid)
    assert r["execution_status"] == "confirmation_required"
    r = chat("yes, confirm", cid)
    assert r["execution_status"] == "completed" and r["data"]["patient_name"] == "Amit Kumar"


# ---------------- permanent records in the database (security rule 9)

def test_confirmed_booking_saved_once_with_audit_trail(client, chat, fake_llm):
    cid, task_id = _restaurant_to_confirmation(chat, fake_llm)
    body = {"conversation_id": cid, "task_id": task_id, "user_id": "user_1", "confirm": True}
    client.post("/api/v1/agent/execute", json=body)
    client.post("/api/v1/agent/execute", json=body)  # repeat must not create a second booking
    db = client.application.extensions["agent"].db
    bookings = db.bookings_for("user_1")
    assert len(bookings) == 1 and bookings[0]["task_id"] == task_id and bookings[0]["status"] == "confirmed"
    trail = [(a.tool, a.confirmed, a.success) for a in db.audit_for_task(task_id)]
    assert trail == [("restaurant_search", False, True), ("restaurant_book", True, True)]


def test_migration_matches_models(tmp_path):
    """`alembic upgrade head` builds the same tables the models describe."""
    import os
    import subprocess
    import sys

    import sqlalchemy as sa

    url = f"sqlite:///{tmp_path / 'm.db'}"
    root = os.path.dirname(os.path.dirname(__file__))
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=root, check=True,
                   env={**os.environ, "DATABASE_URL": url}, capture_output=True)
    from database.models import Base
    insp = sa.inspect(sa.create_engine(url))
    for table in Base.metadata.sorted_tables:
        assert {c["name"] for c in insp.get_columns(table.name)} == set(table.columns.keys())
