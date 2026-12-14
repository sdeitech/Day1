# Vapi Voice Appointment Booking Agent

A minimal end-to-end voice agent that books appointments over a browser web call,
built with:

- **Frontend:** React (Vite) + `@vapi-ai/web` — the "Start Call" button connects directly to Vapi.
- **Backend:** Node.js + Express — receives Vapi's tool-call webhook and actually saves the appointment.
- **Agent:** defined inline in the frontend (no need to pre-create it in the Vapi dashboard) with one tool, `bookAppointment`.

## How it works

1. User clicks **Start Call** in the browser.
2. The frontend calls `vapi.start(assistantConfig)` using your Vapi **public key** — this opens a WebRTC voice call straight from the browser to Vapi's cloud, no backend involved yet.
3. The assistant (GPT-4o-mini + Deepgram STT + PlayHT TTS, configured in [`frontend/src/assistantConfig.js`](frontend/src/assistantConfig.js)) asks for name, phone, service, date, and time.
4. Once confirmed, the assistant calls the `bookAppointment` tool. Vapi's servers send an HTTP POST to your **backend** (`POST /api/vapi/tool-calls`) with the collected arguments.
5. The backend validates the data, checks for a double-booked slot, saves the appointment to `backend/data/appointments.json`, and returns a result string.
6. Vapi speaks that result back to the caller, so the assistant confirms (or asks for a new time) using real backend data — not a hallucinated confirmation.
7. The frontend also polls `GET /api/appointments` to show a live list of bookings next to the transcript.

```
Browser (React) ──WebRTC──> Vapi Cloud ──HTTPS webhook──> Node backend ──> appointments.json
     ^                         |
     └── live transcript via vapi.on("message") events
```

## Prerequisites

- Node.js 18+
- A free [Vapi](https://vapi.ai) account → copy your **Public Key** from Dashboard → API Keys.
- Vapi needs a **publicly reachable URL** for the tool webhook. For local dev, use a tunnel:
  ```bash
  ngrok http 5000
  ```
  Copy the `https://xxxx.ngrok-free.app` URL — you'll use it as the tool's `server.url`.

## Setup

### 1. Backend

```bash
cd backend
cp .env.example .env
npm install
npm run dev
```

Backend runs on `http://localhost:5000`.

### 2. Frontend

```bash
cd frontend
cp .env.example .env
```

Edit `frontend/.env`:

```
VITE_VAPI_PUBLIC_KEY=your_vapi_public_key
VITE_VAPI_TOOL_SERVER_URL=https://<your-ngrok-id>.ngrok-free.app/api/vapi/tool-calls
VITE_BACKEND_URL=http://localhost:5000
```

> `VITE_VAPI_TOOL_SERVER_URL` must be the **public** (ngrok) URL since Vapi's servers call it, not your browser.
> `VITE_BACKEND_URL` can stay `localhost` since the browser calls that one directly.

Then:

```bash
npm install
npm run dev
```

Open `http://localhost:5173`, click **🎙️ Start Call**, allow mic access, and talk to the assistant.

## Project structure

```
vapi-appointment-agent/
├── backend/
│   ├── server.js            # Express app + /api/vapi/tool-calls webhook + /api/appointments
│   ├── store.js              # Simple JSON-file appointment storage
│   └── data/appointments.json
└── frontend/
    └── src/
        ├── App.jsx            # Call button, transcript, appointments list
        ├── assistantConfig.js # Inline Vapi assistant: model, voice, system prompt, bookAppointment tool
        └── index.css
```

## Customizing

- **Change the voice/model:** edit `frontend/src/assistantConfig.js` (`voice`, `model.provider`, `model.model`).
- **Add more tools** (e.g. `cancelAppointment`, `checkAvailability`): add another entry to `model.tools` in `assistantConfig.js`, and handle its `function.name` in `backend/server.js`'s `/api/vapi/tool-calls` handler.
- **Secure the webhook:** set `VAPI_SERVER_SECRET` in `backend/.env` and configure the same value as the tool's "Server URL Secret" in the Vapi dashboard (or add `server.headers` client-side if you create the assistant via the dashboard instead of inline).
- **Swap storage:** replace `backend/store.js` with a real DB (Postgres, Mongo, etc.) — the webhook handler doesn't need to change.

## Notes

- This demo defines the assistant **inline** per call for simplicity. For production, create the assistant once via the [Vapi dashboard or API](https://docs.vapi.ai) and just pass its `assistantId` to `vapi.start(assistantId)` instead.
- Keep your **private/secret** Vapi key out of the frontend — only the public key belongs in `VITE_VAPI_PUBLIC_KEY`.
