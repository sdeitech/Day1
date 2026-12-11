"""End-to-end flows through the API + LangGraph + Booking Engine.
Uses the OFFLINE parser and MOCK providers (not the real Claude model, not real providers)."""
from tests.conftest import booking_row, mock_record_count, new_chat, next_weekday, of_type


async def florist_to_confirmation(chat):
    msgs = await chat.say("Book a bouquet of 20 red roses for tomorrow")
    assert "address" in msgs[-1]["text"].lower()
    msgs = await chat.say("12 MG Road, Indiranagar, Bengaluru 560038")
    assert "recipient" in msgs[-1]["text"].lower()
    msgs = await chat.say("Priya Sharma")
    options = of_type(msgs, "options")
    assert options and options[0]["options"], msgs
    msgs = await chat.select(options[0])
    conf = of_type(msgs, "confirmation")
    assert conf, msgs
    return conf[0]


async def test_florist_happy_path(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    assert conf["total"] and conf["is_mock"] is True
    assert await mock_record_count() == 0          # nothing booked before approval
    r = await chat.approve(conf)
    assert r.status_code == 202
    status = of_type(await chat.new_messages(), "booking_status")[-1]
    assert status["status"] == "CONFIRMED" and status["provider_reference"].startswith("MOCK-FLR-")
    b = await booking_row(conf["booking_id"])
    assert b["status"] == "CONFIRMED" and b["payment_status"] == "CAPTURED" and b["verified_at"] is not None
    assert await mock_record_count() == 1


async def test_doctor_happy_path_reschedule_and_cancel(client):
    chat = await new_chat(client)
    day = next_weekday(1).strftime("%d %b")  # a Tuesday
    msgs = await chat.say(f"Book an appointment with a cardiologist on {day} in Bengaluru")
    assert "patient" in msgs[-1]["text"].lower()
    msgs = await chat.say("Ravi Kumar")
    options = of_type(msgs, "options")[0]
    assert all("Cardiology" in o["title"] for o in options["options"])
    conf = of_type(await chat.select(options), "confirmation")[0]
    assert conf["total"] is None                    # no payment for doctor bookings
    await chat.approve(conf)
    status = of_type(await chat.new_messages(), "booking_status")[-1]
    assert status["status"] == "CONFIRMED" and status["provider_reference"].startswith("MOCK-APT-")
    booking_id = conf["booking_id"]

    # Reschedule via a booking action
    msgs = await chat.action(booking_id, "RESCHEDULE_BOOKING", {"new_date": next_weekday(0).isoformat()})
    resched = of_type(msgs, "options")[0]
    assert resched["purpose"] == "RESCHEDULE"
    conf2 = of_type(await chat.select(resched), "confirmation")[0]
    assert conf2["operation"] == "RESCHEDULE"
    await chat.approve(conf2)
    assert "verified" in of_type(await chat.new_messages(), "booking_status")[-1]["text"]
    b = await booking_row(booking_id)
    assert b["details"]["slot_start_utc"] == resched["options"][0]["starts_at_utc"]
    assert b["status"] == "CONFIRMED" and b["version"] >= 3

    # Cancel via chat
    msgs = await chat.say("Cancel my doctor appointment")
    conf3 = of_type(msgs, "confirmation")[0]
    assert conf3["operation"] == "CANCEL"
    await chat.approve(conf3)
    assert of_type(await chat.new_messages(), "booking_status")[-1]["status"] == "CANCELLED"


async def test_unavailable_product_suggests_alternatives(client):
    chat = await new_chat(client)
    await chat.say("Send 10 blue orchids tomorrow")
    await chat.say("5 Park Street, Hyderabad")
    msgs = await chat.say("Anita")
    options = of_type(msgs, "options")[0]
    assert options["options"] and all(o["is_alternative"] for o in options["options"])
    assert "alternatives" in options["text"]


async def test_ambiguous_request_asks_for_domain_then_keeps_date(client):
    chat = await new_chat(client)
    msgs = await chat.say("Book an appointment next Monday")
    assert "what would you like to book" in msgs[-1]["text"].lower()
    msgs = await chat.say("a dermatologist please")
    assert "city" in msgs[-1]["text"].lower()          # date was kept; city still missing


async def test_unsupported_domain_in_multi_intent(client):
    chat = await new_chat(client)
    msgs = await chat.say("Book flowers for my anniversary and reserve a restaurant for dinner")
    texts = " ".join(m.get("text", "") for m in msgs).lower()
    assert "can't book restaurant" in texts
    assert "which flowers" in texts                     # florist part continues


async def test_medical_advice_refused(client):
    chat = await new_chat(client)
    msgs = await chat.say("What medicine should I take for my chest pain?")
    assert "can't give medical advice" in msgs[-1]["text"]


async def test_florist_address_change_and_track(client):
    chat = await new_chat(client)
    conf = await florist_to_confirmation(chat)
    await chat.approve(conf)
    await chat.new_messages()
    msgs = await chat.action(conf["booking_id"], "UPDATE_BOOKING", {"new_address": "44 Linking Road, Bandra, Mumbai"})
    upd = of_type(msgs, "confirmation")[0]
    assert upd["operation"] == "UPDATE"
    await chat.approve(upd)
    await chat.new_messages()
    b = await booking_row(conf["booking_id"])
    assert b["details"]["city"] == "Mumbai" and b["status"] == "CONFIRMED"
    msgs = await chat.action(conf["booking_id"], "TRACK_BOOKING")
    assert "Linking Road" in msgs[-1]["text"]
