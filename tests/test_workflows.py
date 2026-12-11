"""End-to-end workflow tests: FastAPI TestClient + temporary SQLite DB + httpx.MockTransport."""
from __future__ import annotations

import json
import re
import shutil
from datetime import date, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app

ROOT = Path(__file__).resolve().parent.parent

BISTRO = {
    "id": "bistro",
    "name": "Lakeside Bistro",
    "description": "Restaurant table reservations.",
    "adapter": "http",
    "base_url": "https://api.lakeside-bistro.test/v1",
    "auth_header_env": "BISTRO_API_TOKEN",
    "ref_prefix": "TBL",
    "keywords": ["table", "reserve", "reservation", "restaurant", "dinner", "bistro"],
    "tools": [
        {
            "name": "reserve_table",
            "http_method": "POST",
            "http_path": "/reservations",
            "description": "Reserve a table for a party at a given date and time.",
            "parameters": {
                "guest_name": {"type": "string", "description": "Guest name", "prompt": "Whose name is the table for?"},
                "party_size": {"type": "integer", "description": "Number of guests", "prompt": "How many guests?"},
                "date": {"type": "string", "description": "Date YYYY-MM-DD", "prompt": "Which date?"},
                "time": {"type": "string", "description": "Time HH:MM", "prompt": "What time?"},
            },
            "required": ["guest_name", "party_size", "date", "time"],
        },
        {
            "name": "get_reservation",
            "http_method": "GET",
            "http_path": "/reservations/{reservation_id}",
            "description": "Look up the status of an existing booking by its reference ID.",
            "parameters": {"reservation_id": {"type": "string", "description": "Reference, e.g. TBL-AB12CD"}},
            "required": ["reservation_id"],
        },
    ],
}


@pytest.fixture
def env(tmp_path, monkeypatch):
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.method == "POST" and request.url.path == "/v1/reservations":
            body = json.loads(request.content)
            return httpx.Response(201, json={"reservation_id": "TBL-482913", "status": "confirmed", **body})
        match = re.fullmatch(r"/v1/reservations/(TBL-\w+)", request.url.path)
        if request.method == "GET" and match:
            return httpx.Response(200, json={"reservation_id": match.group(1), "status": "seated"})
        return httpx.Response(404, json={"error": "not found"})

    config = tmp_path / "businesses.json"
    shutil.copy(ROOT / "businesses.json", config)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    app = create_app(db_path=str(tmp_path / "test.db"), config_path=str(config), agent_mode="mock",
                     http_transport=httpx.MockTransport(handler))
    with TestClient(app) as client:
        yield client, requests, config


def chat(client: TestClient, message: str, session: str = "s1") -> dict:
    res = client.post("/api/chat", json={"session_id": session, "message": message})
    assert res.status_code == 200, res.text
    return res.json()


def find_ref(prefix: str, text: str) -> str:
    match = re.search(rf"{prefix}-[A-Z0-9]{{6}}", text)
    assert match, f"no {prefix} reference in: {text}"
    return match.group(0)


# 1 --------------------------------------------------------------------------
def test_health(env):
    client, _, _ = env
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["mode"] == "mock"
    assert "model" in body
    assert client.get("/").status_code == 200


# 2 --------------------------------------------------------------------------
def test_appointment_book_reschedule_cancel(env):
    client, _, _ = env
    providers = client.get("/api/wellness/providers").json()
    assert providers["count"] == 4
    assert client.get("/api/wellness/providers", params={"specialty": "derma"}).json()["count"] == 1

    r = chat(client, "Hi, my name is Jane Doe. Please book an appointment with Dr. Liam Chen "
                     "on 2027-01-15 at 10:30 am for a skin rash")
    assert r["domain"] == "wellness" and r["mode"] == "mock"
    assert r["tool_calls"][0]["name"] == "book_appointment" and r["tool_calls"][0]["ok"]
    ref = find_ref("APT", r["reply"])

    appts = client.get("/api/wellness/appointments", params={"patient_name": "jane"}).json()["appointments"]
    assert len(appts) == 1
    appt = appts[0]
    assert (appt["booking_ref"], appt["doctor_name"], appt["appointment_date"], appt["appointment_time"],
            appt["status"]) == (ref, "Dr. Liam Chen", "2027-01-15", "10:30", "confirmed")
    assert appt["reason"] == "skin rash"

    r = chat(client, f"Please reschedule {ref} to 2027-01-20 at 2pm")
    assert r["tool_calls"][0]["name"] == "reschedule_appointment" and r["tool_calls"][0]["ok"]
    appt = client.get("/api/wellness/appointments").json()["appointments"][0]
    assert (appt["appointment_date"], appt["appointment_time"], appt["status"]) == ("2027-01-20", "14:00",
                                                                                   "rescheduled")

    # double booking the same provider/slot is refused
    r = chat(client, "My name is Bob Stone. Book an appointment with Dr. Liam Chen on 2027-01-20 at 2pm", "s2")
    assert r["tool_calls"][0]["ok"] is False
    assert "already booked" in r["reply"]

    r = chat(client, f"Cancel {ref}")
    assert r["tool_calls"][0]["name"] == "cancel_appointment" and r["tool_calls"][0]["ok"]
    appt = client.get("/api/wellness/appointments", params={"patient_name": "Jane Doe"}).json()["appointments"][0]
    assert appt["status"] == "cancelled"

    r = chat(client, f"Cancel {ref}")
    assert r["tool_calls"][0]["ok"] is False and "already cancelled" in r["reply"]


# 3 --------------------------------------------------------------------------
def test_order_catalog_place_update_cancel(env):
    client, _, _ = env
    r = chat(client, "Show me the flower catalog")
    assert r["domain"] == "florist"
    assert r["tool_calls"][0]["name"] == "list_catalog"
    assert "Classic Red Roses" in r["reply"]
    assert client.get("/api/florist/catalog").json()["count"] == 5
    assert client.get("/api/florist/catalog", params={"query": "tulip"}).json()["count"] == 1

    r = chat(client, 'My name is Tom Baker. I\'d like to order 3 Classic Red Roses delivered to '
                     '221 Baker Street, London on 2027-02-14 with gift message "Happy Valentine\'s Day!"')
    assert r["tool_calls"][0]["name"] == "place_order" and r["tool_calls"][0]["ok"], r["reply"]
    ref = find_ref("ORD", r["reply"])

    order = client.get("/api/florist/orders", params={"customer_name": "tom"}).json()["orders"][0]
    assert order["order_ref"] == ref
    assert order["item_name"] == "Classic Red Roses"
    assert order["quantity"] == 3
    assert order["total_price"] == pytest.approx(149.97)
    assert order["delivery_address"] == "221 Baker Street, London"
    assert order["delivery_date"] == "2027-02-14"
    assert order["gift_message"] == "Happy Valentine's Day!"
    assert order["status"] == "confirmed"

    r = chat(client, f"Please change the delivery date for {ref} to 2027-02-13")
    assert r["tool_calls"][0]["name"] == "update_order" and r["tool_calls"][0]["ok"], r["reply"]
    order = client.get("/api/florist/orders").json()["orders"][0]
    assert (order["delivery_date"], order["status"]) == ("2027-02-13", "updated")

    r = chat(client, f"Cancel order {ref}")
    assert r["tool_calls"][0]["name"] == "cancel_order" and r["tool_calls"][0]["ok"]
    assert client.get("/api/florist/orders").json()["orders"][0]["status"] == "cancelled"

    # weekday date + trailing name must not leak into the address
    r = chat(client, "Order 2 Spring Tulip Medley to 12 Oak St on Friday, my name is Tom Lee", "s4")
    assert r["tool_calls"][0]["ok"], r["reply"]
    order = client.get("/api/florist/orders", params={"customer_name": "Tom Lee"}).json()["orders"][0]
    assert (order["delivery_address"], order["quantity"], order["total_price"]) == ("12 Oak St", 2, 59.98)
    assert date.fromisoformat(order["delivery_date"]).weekday() == 4

    # an out-of-stock item is refused
    r = chat(client, "Order 1 orchid pot to 5 Elm Road on 2027-03-01, my name is Ann Lee", "s3")
    assert r["tool_calls"][0]["ok"] is False and "out of stock" in r["reply"]


# 4 --------------------------------------------------------------------------
def test_multi_turn_slot_filling(env):
    client, _, _ = env
    r = chat(client, "I'd like to book an appointment", "multi")
    assert r["tool_calls"] == [] and "name" in r["reply"].lower()
    r = chat(client, "Sam Lee", "multi")
    assert r["tool_calls"] == [] and "date" in r["reply"].lower()
    r = chat(client, "tomorrow", "multi")
    assert r["tool_calls"] == [] and "time" in r["reply"].lower()
    r = chat(client, "3pm", "multi")
    assert r["tool_calls"][0]["name"] == "book_appointment" and r["tool_calls"][0]["ok"], r["reply"]
    find_ref("APT", r["reply"])
    appt = client.get("/api/wellness/appointments", params={"patient_name": "Sam Lee"}).json()["appointments"][0]
    assert appt["appointment_date"] == (date.today() + timedelta(days=1)).isoformat()
    assert appt["appointment_time"] == "15:00"

    # florist order collected over several turns
    r = chat(client, "I want to order some flowers", "multi2")
    assert "name" in r["reply"].lower()
    chat(client, "Priya Shah", "multi2")
    r = chat(client, "Spring Tulip Medley", "multi2")
    assert "address" in r["reply"].lower()
    r = chat(client, "12 Oak Street, Springfield", "multi2")
    assert "date" in r["reply"].lower()
    r = chat(client, "2027-04-02", "multi2")
    assert r["tool_calls"][0]["ok"], r["reply"]
    order = client.get("/api/florist/orders", params={"customer_name": "Priya"}).json()["orders"][0]
    assert (order["item_name"], order["quantity"], order["total_price"]) == ("Spring Tulip Medley", 1, 29.99)

    # reset clears an unfinished draft
    chat(client, "Book an appointment", "multi3")
    assert client.post("/api/chat/reset", json={"session_id": "multi3"}).json()["ok"]
    r = chat(client, "Show me the doctors", "multi3")
    assert r["tool_calls"][0]["name"] == "list_providers"


# 5 --------------------------------------------------------------------------
def test_dynamic_http_business(env, monkeypatch):
    client, requests, config = env
    monkeypatch.setenv("BISTRO_API_TOKEN", "secret-token")

    bad = client.post("/api/businesses", json={"name": "No id"})
    assert bad.status_code == 400

    res = client.post("/api/businesses", json=BISTRO)
    assert res.status_code == 200, res.text
    ids = [b["id"] for b in client.get("/api/businesses").json()["businesses"]]
    assert ids == ["wellness", "florist", "bistro"]
    persisted = json.loads(config.read_text(encoding="utf-8"))
    assert any(b["id"] == "bistro" for b in persisted["businesses"])

    r = chat(client, "I'd like to reserve a table at Lakeside Bistro", "bistro")
    assert r["domain"] == "bistro" and r["reply"] == "Whose name is the table for?"
    assert chat(client, "Alice Walker", "bistro")["reply"] == "How many guests?"
    assert chat(client, "4", "bistro")["reply"] == "Which date?"
    assert chat(client, "2027-03-05", "bistro")["reply"] == "What time?"
    r = chat(client, "7:30 pm", "bistro")
    assert r["tool_calls"][0]["name"] == "reserve_table" and r["tool_calls"][0]["ok"], r["reply"]
    assert "TBL-482913" in r["reply"]

    sent = requests[-1]
    assert sent.method == "POST" and str(sent.url) == "https://api.lakeside-bistro.test/v1/reservations"
    assert sent.headers["Authorization"] == "Bearer secret-token"
    assert json.loads(sent.content) == {"guest_name": "Alice Walker", "party_size": 4, "date": "2027-03-05",
                                        "time": "19:30"}

    r = chat(client, "What's the status of reservation TBL-778899?", "bistro")
    assert r["tool_calls"][0]["name"] == "get_reservation" and r["tool_calls"][0]["ok"], r["reply"]
    assert requests[-1].method == "GET" and requests[-1].url.path == "/v1/reservations/TBL-778899"
    assert "seated" in r["reply"]
