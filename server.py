"""Web UI for the booking agent.

    python server.py               # then open http://127.0.0.1:8765
    python server.py --port 9000   # use another port

Each browser tab gets its own conversation (session id + app), kept in memory.
"""
import threading
import uuid

import ollama
from flask import Flask, jsonify, request, send_from_directory

from agent import APPS, DEFAULT_MODEL, BookingAgent
from db import connect, init_db

app = Flask(__name__, static_folder="static")
_agents: dict = {}
_lock = threading.Lock()


def _get_agent(session_id: str, app_name: str) -> BookingAgent:
    key = (session_id, app_name)
    with _lock:
        if key not in _agents:
            _agents[key] = BookingAgent(app_name, model=DEFAULT_MODEL, verbose=False)
        return _agents[key]


def _app_name(value) -> str:
    if value not in APPS:
        raise ValueError("app must be 'clinic' or 'florist'")
    return value


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.post("/api/session")
def new_session():
    """Start a fresh conversation; returns the greeting."""
    body = request.get_json(force=True)
    app_name = _app_name(body.get("app"))
    session_id = body.get("session_id") or uuid.uuid4().hex
    with _lock:
        _agents.pop((session_id, app_name), None)
    agent = _get_agent(session_id, app_name)
    return jsonify(session_id=session_id, greeting=agent.greeting, model=DEFAULT_MODEL)


@app.post("/api/chat")
def chat():
    body = request.get_json(force=True)
    message = (body.get("message") or "").strip()
    if not message:
        return jsonify(error="Empty message"), 400
    agent = _get_agent(body.get("session_id", ""), _app_name(body.get("app")))
    history_len = len(agent.messages)
    try:
        reply = agent.chat(message)
    except ollama.ResponseError as e:
        del agent.messages[history_len:]
        hint = f" Run: ollama pull {DEFAULT_MODEL}" if e.status_code == 404 else ""
        return jsonify(error=f"Ollama error: {e.error}.{hint}"), 502
    except ConnectionError:
        del agent.messages[history_len:]
        return jsonify(error="Can't reach Ollama. Start it with: ollama serve"), 502
    return jsonify(reply=reply, tools=agent.tool_events)


@app.get("/api/data")
def data():
    """Live view of the database for the side panel."""
    app_name = _app_name(request.args.get("app"))
    with connect() as conn:
        if app_name == "clinic":
            doctors = [dict(r) for r in conn.execute("SELECT id, name, specialty, fee FROM doctors")]
            records = [dict(r) for r in conn.execute(
                "SELECT printf('APT-%04d', a.id) AS id, a.patient_name AS name, d.name AS detail, "
                "s.slot_date || ' ' || s.slot_time AS date, a.status "
                "FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = s.doctor_id "
                "ORDER BY a.id DESC LIMIT 20")]
            return jsonify(catalog=doctors, records=records)
        products = [dict(r) for r in conn.execute("SELECT id, name, category, price, stock FROM products")]
        records = [dict(r) for r in conn.execute(
            "SELECT printf('ORD-%04d', o.id) AS id, o.customer_name AS name, "
            "'₹' || o.total AS detail, o.delivery_date AS date, o.status "
            "FROM orders o ORDER BY o.id DESC LIMIT 20")]
        return jsonify(catalog=products, records=records)


@app.errorhandler(ValueError)
def bad_request(e):
    return jsonify(error=str(e)), 400


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Booking agent web UI")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    init_db()

    def warm_up():  # load the model into memory now, so the first message isn't slow
        try:
            ollama.chat(model=DEFAULT_MODEL, messages=[{"role": "user", "content": "hi"}],
                        options={"num_ctx": 8192, "num_predict": 1}, keep_alive="30m")
            print("Model loaded and ready.", flush=True)
        except Exception as e:
            print(f"Warm-up failed ({e}). Is Ollama running and the model pulled?", flush=True)

    threading.Thread(target=warm_up, daemon=True).start()
    print(f"Open http://127.0.0.1:{args.port}", flush=True)
    app.run(host="127.0.0.1", port=args.port, threaded=True)
