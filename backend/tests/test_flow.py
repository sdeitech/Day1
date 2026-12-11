def test_full_booking_flow(client):
    # 1. vague message -> follow-up question, no widget yet
    r = client.post("/api/chat/message", json={"message": "I feel unwell"})
    assert r.status_code == 200, r.text
    data = r.json()
    tid = data["thread_id"]
    assert data["pending"] is None
    assert data["messages"][-1]["content"].startswith("Could you describe")

    # 2. clear symptoms -> doctor checkboxes
    data = client.post("/api/chat/message", json={"thread_id": tid, "message": "I have a skin rash"}).json()
    pending = data["pending"]
    assert pending["type"] == "select_doctors"
    doctors = pending["options"]
    assert doctors and all(d["specialty"] == "Dermatologist" for d in doctors)

    # typing while a selection is pending is rejected
    assert client.post("/api/chat/message", json={"thread_id": tid, "message": "hi"}).status_code == 409

    # 3. invalid selection -> same widget with an error
    data = client.post("/api/chat/resume", json={"thread_id": tid, "value": {"doctor_ids": []}}).json()
    assert data["pending"]["type"] == "select_doctors" and data["pending"]["error"]

    # 4. select both doctors -> slots grouped per doctor
    ids = [d["id"] for d in doctors]
    data = client.post("/api/chat/resume", json={"thread_id": tid, "value": {"doctor_ids": ids}}).json()
    assert data["pending"]["type"] == "select_slot"
    groups = data["pending"]["options"]
    assert {g["doctor_id"] for g in groups} == set(ids)
    slot_id = groups[0]["slots"][0]["id"]

    # 5. choose slot -> details form
    data = client.post("/api/chat/resume", json={"thread_id": tid, "value": {"slot_id": slot_id}}).json()
    assert data["pending"]["type"] == "patient_details"

    # 6. bad phone -> error, then valid details -> booked
    data = client.post("/api/chat/resume", json={"thread_id": tid, "value": {"name": "Ravi", "phone": "123"}}).json()
    assert data["pending"]["type"] == "patient_details" and "phone" in data["pending"]["error"]
    data = client.post("/api/chat/resume", json={"thread_id": tid, "value": {"name": "Ravi Kumar", "phone": "+91 98765 43210"}}).json()
    assert data["pending"] is None
    appt = data["appointment"]
    assert appt["patient_name"] == "Ravi Kumar" and appt["appointment_id"]
    assert "booked" in data["messages"][-1]["content"]

    # 7. the booked slot is no longer offered to anyone else
    t2 = client.post("/api/chat/message", json={"message": "skin rash"}).json()
    data = client.post("/api/chat/resume", json={"thread_id": t2["thread_id"], "value": {"doctor_ids": ids}}).json()
    offered = {s["id"] for g in data["pending"]["options"] for s in g["slots"]}
    assert slot_id not in offered

    # 8. history survives a reload
    restored = client.get(f"/api/chat/{tid}").json()
    assert restored["appointment"]["appointment_id"] == appt["appointment_id"]


def test_double_booking_is_blocked(client):
    from app import repository
    slots = repository.open_slots([1])[0]["slots"]
    repository.book_slot(slots[0]["id"], "A", "9999999999", "")
    import pytest
    with pytest.raises(repository.SlotUnavailableError):
        repository.book_slot(slots[0]["id"], "B", "8888888888", "")
