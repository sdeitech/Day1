"""Local web UI for the agent (Groq runtime). Standard library only.

    python webapp.py              # http://127.0.0.1:8765

A chat-only screen: past conversations on the left, the chat on the right. Sensitive actions
(book / reschedule / cancel / checkout / notify) appear in the chat as Approve / Decline cards.
"My bookings" shows the appointments, orders and messages saved so far.

Everything is saved in one SQLite file, .agent_state/data.db (AGENT_STATE_DIR changes the folder):
conversations (and the model's history, so a chat can continue after a restart), appointments,
carts, orders, remaining stock and notifications. Preferences are JSON files in
.agent_state/preferences/. Delete the .agent_state folder to start the demo from scratch.
"""

from __future__ import annotations

import json
import os
import re
import threading
import traceback
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
try:
    from dotenv import load_dotenv
    load_dotenv(ROOT / ".env")
except ImportError:
    pass

from agent import AgentEvents, ApprovalDecision, build_services, get_settings  # noqa: E402
from agent.groq_runtime import DEFAULT_GROQ_MODEL, GroqClinicFlowerAgent  # noqa: E402
from agent.storage import Store  # noqa: E402

HOST, PORT = "127.0.0.1", int(os.getenv("WEB_PORT", "8765"))
APPROVAL_TIMEOUT_S = 600
CONV_ID = re.compile(r"^[a-f0-9]{12}$")

ACTION_LABELS = {
    "book_appointment": "Book appointment",
    "reschedule_appointment": "Reschedule appointment",
    "cancel_appointment": "Cancel appointment",
    "checkout_order": "Place flower order",
    "send_notification": "Send message",
}


# Short status line shown under the chat while the agent works (no tool details are shown).
STATUS = {
    "search_clinics": "Looking for clinics near you…", "search_doctors": "Finding doctors…",
    "get_doctor_availability": "Checking the doctor's schedule…", "get_available_slots": "Checking open slots…",
    "search_flowers": "Browsing flowers…", "get_flower_details": "Looking at the bouquet…",
    "check_flower_availability": "Checking stock and delivery…", "add_to_cart": "Updating your cart…",
    "get_cart_details": "Checking your cart…", "track_flower_order": "Tracking your order…",
    "get_appointment_details": "Looking up your appointments…",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class Conversation:
    """One chat: its visible messages, the agent that answers it, and pending approvals."""

    def __init__(self, app: "App", cid: str, record: dict | None = None):
        self.app, self.id = app, cid
        record = record or {}
        self.title: str = record.get("title") or "New chat"
        self.created_at: str = record.get("created_at") or now_iso()
        self.items: list[dict] = record.get("items", [])
        for item in self.items:  # approvals left open when the server stopped can't be answered now
            if item["role"] == "approval" and item.get("status") == "pending":
                item["status"] = "expired"
        self.busy = False
        self.status = ""
        self.lock = threading.Lock()
        self.pending: dict[str, dict] = {}
        events = AgentEvents(on_text=self._on_progress,
                             on_tool_call=lambda name, args: setattr(self, "status", STATUS.get(name, "Working on it…")))
        self.agent = GroqClinicFlowerAgent(app.settings, app.services, self.approve, events=events)
        if record.get("llm_history"):
            self.agent.messages[1:] = record["llm_history"]  # keep today's system prompt, restore the rest

    def _on_progress(self, text: str) -> None:
        if "rate limit" in text.lower() or "waiting" in text.lower():
            self.status = "The free AI service asked us to slow down, continuing in a moment…"

    def save(self) -> None:
        self.app.store.put("conversation", self.id, {
            "title": self.title, "created_at": self.created_at, "updated_at": now_iso(),
            "items": self.items, "llm_history": self.agent.messages[1:],
        }, self.app.settings.user_id)

    def add(self, role: str, **data) -> dict:
        item = {"id": uuid.uuid4().hex[:10], "role": role, "at": now_iso(), **data}
        with self.lock:
            self.items.append(item)
        self.save()
        return item

    # --- human-in-the-loop: the agent thread waits until the user answers in the chat
    def approve(self, request) -> ApprovalDecision:
        item = self.add("approval", action=ACTION_LABELS.get(request.tool_name, request.tool_name),
                        summary=request.summary, status="pending")
        slot = {"event": threading.Event(), "decision": ApprovalDecision(False, "No answer in time.")}
        self.pending[item["id"]] = slot
        self.status = "Waiting for your approval…"
        answered = slot["event"].wait(APPROVAL_TIMEOUT_S)
        self.pending.pop(item["id"], None)
        item["status"] = ("approved" if slot["decision"].approved else "declined") if answered else "expired"
        self.status = "Working on it…"
        self.save()
        return slot["decision"]

    def answer(self, item_id: str, approved: bool) -> bool:
        slot = self.pending.get(item_id)
        if not slot:
            return False
        slot["decision"] = ApprovalDecision(approved, None if approved else "The user declined.")
        slot["event"].set()
        return True

    def chat(self, text: str) -> bool:
        with self.lock:
            if self.busy:
                return False
            self.busy = True
        if self.title == "New chat":
            self.title = text[:48] + ("…" if len(text) > 48 else "")
        self.status = "Working on it…"
        self.add("user", text=text)

        def run():
            try:
                result = self.agent.chat(text)
                self.add("assistant", text=result.text or "(no reply)")
            except Exception as exc:  # rate limit, bad key, network... shown in the chat
                traceback.print_exc()
                self.add("error", text=friendly_error(exc))
            finally:
                self.busy = False
                self.status = ""
                self.save()

        threading.Thread(target=run, daemon=True).start()
        return True

    def view(self) -> dict:
        with self.lock:
            items = list(self.items)
        return {"id": self.id, "title": self.title, "busy": self.busy, "status": self.status, "items": items}


def friendly_error(exc: Exception) -> str:
    name, text = type(exc).__name__, str(exc)
    if "tokens per day" in text:
        return "Today's free AI quota is used up. Please try again later (the quota resets within a day)."
    if "RateLimit" in name or "429" in text:
        return "The free AI service is busy right now (rate limit). Please wait a minute and send again."
    if "Authentication" in name or "401" in text:
        return "The AI key was rejected. Check GROQ_API_KEY in the .env file."
    if "Connection" in name or "Timeout" in name:
        return "Couldn't reach the AI service. Check the internet connection and try again."
    return f"Something went wrong ({name}). Please try again."


class App:
    def __init__(self):
        self.settings = get_settings()
        self.store = Store(Path(self.settings.state_dir) / "data.db")
        self.services = build_services(self.settings, store=self.store)
        self.conversations: dict[str, Conversation] = {}
        self.lock = threading.Lock()

    def get(self, cid: str) -> Conversation | None:
        if not CONV_ID.match(cid or ""):
            return None
        with self.lock:
            conv = self.conversations.get(cid)
            if conv is None:
                record = self.store.get("conversation", cid)
                if record is None:
                    return None
                conv = self.conversations[cid] = Conversation(self, cid, record)
            return conv

    def new(self) -> Conversation:
        cid = uuid.uuid4().hex[:12]
        with self.lock:
            conv = self.conversations[cid] = Conversation(self, cid)
        conv.save()
        return conv

    def list(self) -> list[dict]:
        rows = self.store.all("conversation", self.settings.user_id)
        return [{"id": r["id"], "title": r["data"]["title"], "updated_at": r["updated_at"]}
                for r in rows if r["data"].get("items")]

    def records(self) -> dict:
        uid = self.settings.user_id
        orders = sorted((o for o in self.services.flourish._orders.values() if o["user_id"] == uid),
                        key=lambda o: o["placed_at"], reverse=True)
        return {
            "appointments": self.services.clinic.get_appointment_details(uid, status="all")["appointments"],
            "orders": orders,
            "cart": self.services.flourish.get_cart_details(uid),
            "notifications": [n for n in reversed(self.services.common.outbox) if n["user_id"] == uid],
            "model": os.getenv("GROQ_MODEL") or DEFAULT_GROQ_MODEL,
        }


APP: App | None = None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # keep the console quiet
        pass

    def _json(self, data, status=200):
        body = json.dumps(data, default=str).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        try:
            return json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            return {}

    def do_GET(self):
        path = urlparse(self.path).path
        if path in ("/", "/index.html"):
            body = (ROOT / "web" / "index.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif path == "/api/conversations":
            self._json({"conversations": APP.list()})
        elif path.startswith("/api/conversations/"):
            conv = APP.get(path.rsplit("/", 1)[-1])
            self._json(conv.view() if conv else {"error": "not found"}, 200 if conv else 404)
        elif path == "/api/records":
            self._json(APP.records())
        else:
            self._json({"error": "not found"}, 404)

    def do_POST(self):
        path = urlparse(self.path).path
        data = self._body()
        if path == "/api/conversations":
            return self._json(APP.new().view())
        if path == "/api/chat":
            conv = APP.get(str(data.get("conversation_id", "")))
            text = str(data.get("text", "")).strip()[:4000]
            if not conv or not text:
                return self._json({"error": "unknown conversation or empty message"}, 400)
            ok = conv.chat(text)
            return self._json({"ok": ok}, 200 if ok else 409)
        if path == "/api/approve":
            conv = APP.get(str(data.get("conversation_id", "")))
            ok = bool(conv) and conv.answer(str(data.get("item_id", "")), bool(data.get("approved")))
            return self._json({"ok": ok}, 200 if ok else 404)
        self._json({"error": "not found"}, 404)


def main() -> None:
    global APP
    if not os.getenv("GROQ_API_KEY"):
        raise SystemExit("GROQ_API_KEY is not set. Add it to .env (free key: https://console.groq.com/keys).")
    APP = App()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Clinic & Flourish assistant: http://{HOST}:{PORT}  (data: {APP.store.path})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
