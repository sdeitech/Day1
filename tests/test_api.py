from datetime import date, timedelta

from app import create_app


def test_conversation_api_and_confirmation_flow(tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    app = create_app(
        {
            "TESTING": True,
            "DATABASE_PATH": str(tmp_path / "api.sqlite"),
        }
    )
    client = app.test_client()

    page = client.get("/")
    assert page.status_code == 200
    assert b"Book an appointment" in page.data

    started = client.post("/api/conversations")
    assert started.status_code == 201
    conversation_id = started.get_json()["conversation_id"]

    details = [
        "Morgan Chen",
        "4155550123",
        "Seattle",
        "Cardiology",
        (date.today() + timedelta(days=10)).isoformat(),
        "10:30 AM",
    ]
    response = None
    for value in details:
        response = client.post(
            f"/api/conversations/{conversation_id}/messages",
            json={"message": value},
        )
    assert response.get_json()["stage"] == "confirmation"

    confirmed = client.post(f"/api/conversations/{conversation_id}/confirm", json={})
    appointment_id = confirmed.get_json()["appointment_id"]
    assert confirmed.get_json()["stage"] == "booked"
    fetched = client.get(f"/api/appointments/{appointment_id}")
    assert fetched.status_code == 200
    assert fetched.get_json()["appointment"]["patient_name"] == "Morgan Chen"


def test_unknown_conversation_returns_not_found(tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    app = create_app(
        {"TESTING": True, "DATABASE_PATH": str(tmp_path / "api.sqlite")}
    )
    response = app.test_client().post(
        "/api/conversations/missing/messages", json={"message": "Hello"}
    )
    assert response.status_code == 404
