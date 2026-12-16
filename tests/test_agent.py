from datetime import date, timedelta

from agent import extract_patient_fields
from conftest import fill_conversation


def test_greeting_starts_by_asking_for_patient_name(agent):
    response = agent.start()
    assert "Hello" in response["message"]
    assert "full name" in response["message"]


def test_patient_can_provide_multiple_details_in_one_message(agent, future_date):
    conversation = agent.start()["conversation_id"]
    message = (
        "My name is Jordan Lee, phone: +1 415 555 0198, location: Boston, "
        f"specialty: Cardiology, date: {future_date}, time: 9:30 AM"
    )
    response = agent.process(conversation, message)
    assert response["stage"] == "confirmation"
    assert response["summary"]["Patient Name"] == "Jordan Lee"
    assert response["summary"]["Preferred Time"] == "09:30"


def test_patient_can_change_appointment_date(agent, complete_details):
    conversation = agent.start()["conversation_id"]
    fill_conversation(agent, conversation, complete_details)
    edited = (date.today() + timedelta(days=21)).isoformat()
    response = agent.process(conversation, f"change appointment date to {edited}")
    assert response["stage"] == "confirmation"
    assert response["summary"]["Appointment Date"] == edited


def test_patient_can_cancel_draft_without_booking(agent, complete_details, database):
    conversation = agent.start()["conversation_id"]
    fill_conversation(agent, conversation, complete_details)
    response = agent.process(conversation, "cancel my appointment")
    assert response["stage"] == "cancelled"
    assert "No appointment was booked" in response["message"]
    assert database.is_available(complete_details)


def test_plain_answer_is_saved_for_the_currently_requested_field(agent):
    conversation = agent.start()["conversation_id"]
    response = agent.process(conversation, "Morgan Chen")
    assert response["stage"] == "collecting"
    assert agent.conversations[conversation]["fields"]["patient_name"] == "Morgan Chen"


def test_unrecognized_confirmation_input_does_not_decline(agent, complete_details):
    conversation = agent.start()["conversation_id"]
    fill_conversation(agent, conversation, complete_details)
    response = agent.process(conversation, "I have a question")
    assert response["stage"] == "confirmation"
    assert response["summary"]["Patient Name"] == complete_details["patient_name"]


def test_medical_diagnosis_question_is_not_saved_as_patient_name(agent):
    conversation = agent.start()["conversation_id"]
    response = agent.process(conversation, "Can you diagnose my headache?")
    assert "can't provide medical diagnosis" in response["message"]
    assert "patient_name" not in agent.conversations[conversation]["fields"]


def test_gemini_failure_uses_local_extraction(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")

    import google.genai

    def fail_client(**_kwargs):
        raise RuntimeError("unavailable")

    monkeypatch.setattr(google.genai, "Client", fail_client)
    fields, failed = extract_patient_fields("My name is Taylor Morgan, phone: 4155550100")
    assert failed is True
    assert fields["patient_name"] == "Taylor Morgan"
    assert fields["phone"] == "4155550100"
