"""Authentication and per-user isolation."""
from __future__ import annotations


def test_login_creates_user_and_returns_token(client):
    response = client.post("/api/auth/login", json={"display_name": "Yamini"})
    assert response.status_code == 200
    body = response.json()
    assert body["user"]["display_name"] == "Yamini"
    assert body["token"]
    assert body["ai_mode"] == "offline"  # no API key configured in tests


def test_login_is_idempotent_for_the_same_name(client):
    first = client.post("/api/auth/login", json={"display_name": "Repeat"}).json()
    second = client.post("/api/auth/login", json={"display_name": "Repeat"}).json()
    assert first["user"]["id"] == second["user"]["id"]


def test_login_rejects_blank_and_short_names(client):
    assert client.post("/api/auth/login", json={"display_name": "  "}).status_code == 422
    assert client.post("/api/auth/login", json={"display_name": "a"}).status_code == 422
    assert client.post("/api/auth/login", json={"display_name": "<script>"}).status_code == 422


def test_me_requires_a_valid_token(client, user_headers):
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer nope"}).status_code == 401
    assert client.get("/api/auth/me", headers=user_headers).status_code == 200


def test_forged_token_is_rejected(client, auth):
    session = auth("Victim")
    body, _, _sig = session["token"].partition(".")
    forged = f"{body}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {forged}"})
    assert response.status_code == 401


def test_users_cannot_see_each_other_bookings(client, auth, tomorrow):
    alice = auth("Alice")
    bob = auth("Bob")
    card = client.post(
        "/api/bookings/flowers",
        headers=alice["headers"],
        json={
            "sku": "FLW-ROSE-RED", "quantity": 6, "recipient_name": "Rhea",
            "delivery_address": "42 MG Road, Bengaluru 560001", "delivery_date": tomorrow,
        },
    ).json()

    assert client.get("/api/bookings", headers=bob["headers"]).json() == []
    assert client.get(f"/api/bookings/{card['booking_id']}", headers=bob["headers"]).status_code == 404
    assert client.get(f"/api/bookings/{card['booking_id']}", headers=alice["headers"]).status_code == 200


def test_healthz_reports_database_and_mode(client):
    body = client.get("/healthz").json()
    assert body["status"] == "ok"
    assert body["database"] == "ok"
    assert body["test_system"] is True
    assert body["ai_mode"] in ("offline", "claude")
