"""HTTP + WebSocket API tests."""
from __future__ import annotations

import base64
import random
from datetime import timedelta

import httpx
from fastapi.testclient import TestClient

from app.ai.providers import factory
from app.ai.providers.base import LLMResponse
from app.core.config import get_settings
from app.core.timeutils import clinic_now
from app.main import app
from tests.fakes import FakeSTT, FakeTTS, ScriptedLLM

STAFF = {"Authorization": f"Bearer {get_settings().staff_api_key}"}


def client() -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


async def test_catalog_endpoints():
    async with client() as c:
        sp = (await c.get("/api/specialties")).json()
        assert {s["code"] for s in sp} >= {"cardiology", "dermatology"}
        docs = (await c.get("/api/doctors", params={"specialty": "heart doctor"})).json()
        assert docs and all(d["specialty"] == "Cardiology" for d in docs)
        day = None
        for i in range(1, 8):
            d = (clinic_now("Asia/Kolkata") + timedelta(days=i)).date().isoformat()
            r = (await c.get("/api/doctors/availability", params={"date": d, "specialty": "cardiology"})).json()
            if r["slots"]:
                day = r
                break
        assert day and day["slots"][0]["doctor"].startswith("Dr.")
        assert (await c.get("/api/doctors", params={"specialty": "astrology"})).status_code == 404


async def test_staff_appointment_lifecycle_and_auth():
    async with client() as c:
        d = (clinic_now("Asia/Kolkata") + timedelta(days=5)).date().isoformat()
        slots = (await c.get("/api/doctors/availability", params={"date": d, "specialty": "general medicine"})).json()["slots"]
        body = {"slot_id": slots[-1]["slot_id"], "patient": {"full_name": "Kiran Joshi", "phone": "9" + str(random.randint(10**8, 10**9 - 1))}}
        assert (await c.post("/api/appointments", json=body)).status_code == 401
        r = await c.post("/api/appointments", json=body, headers=STAFF)
        assert r.status_code == 201, r.text
        code = r.json()["appointment_id"]
        again = await c.post("/api/appointments", json=body, headers=STAFF)
        assert again.status_code == 409 and again.json()["error"]["code"] == "slot_unavailable"
        got = (await c.get(f"/api/appointments/{code}", headers=STAFF)).json()
        assert got["status"] == "BOOKED"
        r = await c.patch(f"/api/appointments/{code}/reschedule", json={"new_slot_id": slots[-2]["slot_id"]}, headers=STAFF)
        assert r.status_code == 200 and r.json()["time"] == slots[-2]["time"]
        r = await c.patch(f"/api/appointments/{code}/cancel", json={"reason": "unwell"}, headers=STAFF)
        assert r.json()["status"] == "CANCELLED"


async def test_voice_session_requires_consent_and_token():
    async with client() as c:
        r = await c.post("/api/voice/session", json={"recording_consent": False})
        assert r.status_code == 400 and r.json()["error"]["code"] == "consent_required"
        assert (await c.post("/api/voice/message", json={"text": "hi"})).status_code == 401
        assert (await c.post("/api/voice/message", json={"text": "hi"}, headers={"X-Session-Token": "x.1.y"})).status_code == 401


async def test_voice_message_rest_with_audio():
    factory.override("llm", ScriptedLLM(lambda m: LLMResponse("Sure! Which specialist would you like to consult?")))
    factory.override("stt", FakeSTT("Hi, I want to book an appointment."))
    factory.override("tts", FakeTTS())
    async with client() as c:
        s = (await c.post("/api/voice/session", json={"recording_consent": True})).json()
        files = {"audio": ("a.webm", b"\x1a\x45\xdf\xa3" + b"0" * 4000, "audio/webm")}
        r = await c.post("/api/voice/message", files=files, headers={"X-Session-Token": s["token"]})
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["transcript"] == "Hi, I want to book an appointment."
        assert data["reply"].startswith("Sure!")
        assert base64.b64decode(data["audio_base64"]).startswith(b"AUDIO[")


def test_websocket_stream_round_trip():
    """Greeting, then streamed PCM audio -> transcript -> reply text -> audio chunks."""
    import app.db.session as dbs
    import app.sessions.store as st

    # TestClient runs the app on its own event loop; give it fresh connection pools.
    dbs._engine = dbs._sessionmaker = None
    st._client = None
    factory.override("llm", ScriptedLLM(lambda m: LLMResponse("Which date would you prefer?")))
    factory.override("stt", FakeSTT("Cardiologist."))
    factory.override("tts", FakeTTS())
    try:
        with TestClient(app) as tc:
            token = tc.post("/api/voice/session", json={"recording_consent": True}).json()["token"]
            with tc.websocket_connect("/api/voice/stream") as ws:
                ws.send_json({"type": "auth", "token": token})
                types = []
                while "audio_done" not in types:
                    types.append(ws.receive_json()["type"])
                assert types[0] == "ready" and "assistant_text" in types
                while ws.receive_json() != {"type": "state", "state": "listening"}:
                    pass
                ws.send_json({"type": "audio_start", "sample_rate": 16000})
                ws.send_bytes(b"\x00\x01" * 16000)  # 1 s of PCM
                ws.send_json({"type": "audio_end"})
                events = []
                while not events or events[-1].get("type") != "audio_done":
                    events.append(ws.receive_json())
                transcript = next(e for e in events if e["type"] == "transcript")
                reply = next(e for e in events if e["type"] == "assistant_text" and e["final"])
                assert transcript["text"] == "Cardiologist."
                assert reply["text"] == "Which date would you prefer?"
                ws.send_json({"type": "end_session"})
    finally:
        dbs._engine = dbs._sessionmaker = None
        st._client = None
