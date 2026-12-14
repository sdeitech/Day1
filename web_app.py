"""Simple web UI and HTTP server for the Clinic Receptionist Agent."""

import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from agent import ClinicAgent
from appointment_store import AppointmentStore
from clinic_data import CLINIC_INFO, DOCTORS

STORE = AppointmentStore(Path("appointments.json"))
AGENT = ClinicAgent(store=STORE)

HTML_PAGE = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sunrise Health Clinic — Receptionist Agent</title>
  <style>
    :root {
      --bg: #f4f7fb;
      --card: #ffffff;
      --primary: #0f766e;
      --primary-dark: #115e59;
      --text: #1e293b;
      --muted: #64748b;
      --border: #e2e8f0;
      --bot-bg: #f1f5f9;
      --user-bg: #0f766e;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      justify-content: center;
      padding: 24px;
    }
    .container {
      width: 100%;
      max-width: 820px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      height: calc(100vh - 48px);
    }
    header {
      padding: 18px 24px;
      background: var(--primary);
      color: #fff;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    header h1 { font-size: 1.15rem; font-weight: 600; }
    header p { font-size: 0.82rem; opacity: 0.9; margin-top: 2px; }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding: 12px 20px;
      border-bottom: 1px solid var(--border);
      background: #fafcff;
    }
    .chip {
      border: 1px solid var(--border);
      background: #fff;
      color: var(--text);
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 0.82rem;
      cursor: pointer;
      transition: all 0.15s;
    }
    .chip:hover {
      border-color: var(--primary);
      color: var(--primary);
    }
    #chat {
      flex: 1;
      padding: 20px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .msg {
      max-width: 78%;
      padding: 10px 14px;
      border-radius: 12px;
      line-height: 1.45;
      font-size: 0.94rem;
      white-space: pre-wrap;
    }
    .bot {
      align-self: flex-start;
      background: var(--bot-bg);
      color: var(--text);
      border-bottom-left-radius: 4px;
    }
    .user {
      align-self: flex-end;
      background: var(--user-bg);
      color: #fff;
      border-bottom-right-radius: 4px;
    }
    form {
      display: flex;
      gap: 10px;
      padding: 14px 20px;
      border-top: 1px solid var(--border);
      background: #fff;
    }
    input[type="text"] {
      flex: 1;
      padding: 10px 14px;
      border: 1px solid var(--border);
      border-radius: 10px;
      font-size: 0.95rem;
      outline: none;
    }
    input[type="text"]:focus { border-color: var(--primary); }
    button[type="submit"] {
      background: var(--primary);
      color: #fff;
      border: none;
      padding: 10px 18px;
      border-radius: 10px;
      font-size: 0.95rem;
      font-weight: 500;
      cursor: pointer;
    }
    button[type="submit"]:hover { background: var(--primary-dark); }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Sunrise Health Clinic</h1>
        <p>Book, reschedule, cancel appointments • Timings, fees &amp; location • Staff handover</p>
      </div>
    </header>
    <div class="chips">
      <button class="chip" onclick="sendQuick('Where are you located?')">Location</button>
      <button class="chip" onclick="sendQuick('What are your clinic timings?')">Timings</button>
      <button class="chip" onclick="sendQuick('What are your consultation fees?')">Fees</button>
      <button class="chip" onclick="sendQuick('Book an appointment')">Book Appointment</button>
      <button class="chip" onclick="sendQuick('List appointments')">My Appointments</button>
      <button class="chip" onclick="sendQuick('I have chest pain')">Urgent Help</button>
    </div>
    <div id="chat">
      <div class="msg bot">Hello! Welcome to Sunrise Health Clinic. How can I help you today?</div>
    </div>
    <form id="chat-form">
      <input id="msg-input" type="text" placeholder="Type your message..." autocomplete="off" required />
      <button type="submit">Send</button>
    </form>
  </div>

  <script>
    const chat = document.getElementById('chat');
    const form = document.getElementById('chat-form');
    const input = document.getElementById('msg-input');

    function appendMessage(text, cls) {
      const div = document.createElement('div');
      div.className = 'msg ' + cls;
      div.textContent = text;
      chat.appendChild(div);
      chat.scrollTop = chat.scrollHeight;
    }

    async function sendMessage(text) {
      appendMessage(text, 'user');
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text })
        });
        const data = await res.json();
        appendMessage(data.reply, 'bot');
      } catch (err) {
        appendMessage('Error connecting to server.', 'bot');
      }
    }

    function sendQuick(text) {
      sendMessage(text);
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      sendMessage(text);
    });
  </script>
</body>
</html>
"""


class ClinicHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path == "/" or self.path == "/index.html":
            body = HTML_PAGE.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path == "/api/appointments":
            appts = [
                {
                    "id": a.appointment_id,
                    "patient": a.patient_name,
                    "doctor": DOCTORS[a.doctor_id].name,
                    "day": a.day,
                    "slot": a.slot,
                }
                for a in STORE.list_active()
            ]
            body = json.dumps({"appointments": appts}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_error(404, "Not Found")

    def do_POST(self) -> None:
        if self.path != "/api/chat":
            self.send_error(404, "Not Found")
            return
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8")
        payload = json.loads(raw or "{}")
        message = payload.get("message", "")
        reply = AGENT.handle_message(message)
        body = json.dumps({"reply": reply}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        return


def main(host: str = "127.0.0.1", port: int = 8000) -> None:
    server = HTTPServer((host, port), ClinicHandler)
    print(f"{CLINIC_INFO['name']} web UI running at http://{host}:{port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
