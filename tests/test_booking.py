from conftest import fill_conversation


def test_successful_booking_saves_and_returns_unique_id(agent, complete_details, database):
    conversation = agent.start()["conversation_id"]
    fill_conversation(agent, conversation, complete_details)
    response = agent.confirm(conversation)
    saved = database.get_appointment(response["appointment_id"])
    assert response["stage"] == "booked"
    assert saved["status"] == "booked"
    assert saved["patient_name"] == complete_details["patient_name"]


def test_confirmation_is_idempotent(agent, complete_details, database):
    conversation = agent.start()["conversation_id"]
    fill_conversation(agent, conversation, complete_details)
    first = agent.confirm(conversation)
    second = agent.confirm(conversation)
    assert first["appointment_id"] == second["appointment_id"]
    assert database.get_appointment(first["appointment_id"]) is not None


def test_unavailable_slot_is_not_booked(agent, complete_details, database):
    database.create_appointment(complete_details)
    conversation = agent.start()["conversation_id"]
    response = fill_conversation(agent, conversation, complete_details)
    assert response["stage"] == "collecting"
    assert "unavailable" in response["message"]
    assert not any(
        database.get_appointment(appointment_id)
        for appointment_id in [response.get("appointment_id")]
        if appointment_id
    )


def test_confirm_rechecks_availability_before_saving(agent, complete_details, database):
    conversation = agent.start()["conversation_id"]
    fill_conversation(agent, conversation, complete_details)
    database.create_appointment(complete_details)
    response = agent.confirm(conversation)
    assert response["stage"] == "collecting"
    assert "just taken" in response["message"]


def test_declining_final_confirmation_does_not_book(agent, complete_details, database):
    conversation = agent.start()["conversation_id"]
    fill_conversation(agent, conversation, complete_details)
    response = agent.process(conversation, "No, thanks")
    assert response["stage"] == "declined"
    assert database.is_available(complete_details)


def test_booked_appointment_can_be_cancelled(agent, complete_details, database):
    conversation = agent.start()["conversation_id"]
    fill_conversation(agent, conversation, complete_details)
    confirmed = agent.confirm(conversation)
    response = agent.process(conversation, "cancel my appointment")
    assert response["stage"] == "cancelled"
    assert database.get_appointment(confirmed["appointment_id"])["status"] == "cancelled"


def test_appointment_can_be_retrieved_by_id(agent, complete_details, database):
    conversation = agent.start()["conversation_id"]
    fill_conversation(agent, conversation, complete_details)
    confirmed = agent.confirm(conversation)
    assert database.get_appointment(confirmed["appointment_id"])["phone"] == complete_details["phone"]
