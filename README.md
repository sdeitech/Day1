# 🩺 Health Assistant — Agentic AI Web App

A chat assistant that books doctor appointments, checks the weather and does everyday
calculations. It's an **Expo web app** (React Native for Web) talking to a **Python agent
built with Google ADK**, powered by **Gemini** with a free Google AI Studio key.

| Start screen | Weather and booking flow |
|---|---|
| ![Start screen with quick prompts](docs/screenshots/home.jpg) | ![Chat showing live weather for Mohali and a cardiologist booking](docs/screenshots/chat-weather-booking.jpg) |

## How it works

```
Browser (Expo web, :8081)
   │  /api/...   ← Metro dev proxy (web/metro.config.js)
   ▼
adk api_server (Python, :8000)
   │
   ▼
Gemini decides which tool to call  →  tools.py does the real work
                                      (bookings in appointments.json,
                                       weather from free Open-Meteo)
```

- **Deterministic** (`tools.py`): availability, booking, double-booking check, cancel, weather, math
- **AI** (Gemini): understands requests, picks a specialty from symptoms, writes replies
- **Agentic**: plans date → doctors → slots → confirm → book, calling a tool at each step

The agent always shows a summary and asks **"Shall I book this?"** before it books anything,
and it never invents slots.

## Project structure

```
health_assistant_project/
├── backend/
│   ├── health_assistant/
│   │   ├── agent.py          Agent instructions, tool list, Gemini model + retry settings
│   │   ├── tools.py          Deterministic tools (booking, weather, time, math)
│   │   ├── __init__.py
│   │   └── .env              Your Gemini API key (not committed)
│   ├── requirements.txt
│   └── test_tools.py         Tool tests (no API key needed)
├── web/
│   ├── App.js                Chat UI
│   ├── agentApi.js           Calls the ADK backend (/apps/.../sessions and /run)
│   ├── config.js             API_URL ('/api' in development)
│   ├── metro.config.js       Dev proxy: /api/* → http://127.0.0.1:8000
│   ├── app.json  package.json
└── docs/screenshots/
```

## Requirements

- **Python 3.10+**
- **Node.js 22.13 or newer.** Expo SDK 58 doesn't start on Node 20. If you use nvm, run `nvm install 22 && nvm alias default 22 && nvm use 22`.
- A free Gemini API key from https://aistudio.google.com/apikey

## Setup and run

### 1. API key
Create `backend/health_assistant/.env`:
```
GOOGLE_GENAI_USE_VERTEXAI=FALSE
GOOGLE_API_KEY=your-key-here
```

### 2. Backend (Terminal 1)
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python test_tools.py               # "All tool tests passed"
adk api_server --port 8000 --allow_origins http://localhost:8081
```
Check it's up: http://localhost:8000/list-apps should return `["health_assistant"]`.

### 3. Web app (Terminal 2)
```bash
cd web
npm install
npx expo start --web               # opens http://localhost:8081
```

In development, the app sends its requests to `/api` on its own port (8081), and Metro passes them on to the
backend on port 8000. This avoids CORS problems, and it also works in browsers that block a
page from calling another local port (such as the Claude desktop app's built-in browser).

## Try it

- "Book a cardiologist tomorrow at 10" → checks slots, asks name and phone, confirms, books
- "Show my appointments for 9876543210" / "Cancel APT-XXXXXX"
- "Weather in Mohali tomorrow?"
- "What's 18% GST on 1200?"
- "I have a skin rash, whom should I see?"

Under each reply, the app lists the tools the agent called (🔧).

## Gemini free-tier limits

The free tier has a small **daily request limit per model** (20 requests a day for the model
`gemini-flash-latest` pointed to when this was tested), and each chat turn can use several
requests, one for each tool step. When the limit is reached the app shows "Agent error 500", and the
backend log shows `429 RESOURCE_EXHAUSTED`. In that case:

- wait for the daily reset, or
- switch `model=` in `agent.py` to another model with its own quota (for example
  `gemini-flash-lite-latest`) and restart the backend, or
- enable billing on the key.

Brief "503 model is experiencing high demand" errors are retried automatically (up to 5 times)
through `retry_options` in `agent.py`.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `TypeError: ...glob(...) is not a function` when starting Expo | Node is older than 22.13. Upgrade Node (with nvm: `nvm use 22`), then `rm -rf node_modules && npm install`. |
| Port 8081 already in use | Another Metro/Expo app is running. Stop it, or run `npx expo start --web --port 8082`. |
| "Cannot reach the agent server" | The backend isn't running on port 8000. Start it (step 2) and click **New chat**. |
| "Agent error 500" | Usually a Gemini quota (429) or overload (503) error. See *Gemini free-tier limits*. |
| Changes to `agent.py` or `metro.config.js` don't take effect | Restart the backend or Expo, respectively. |

## Deploying

- Web: `npm run build` creates a static site in `web/dist` (Netlify, Vercel or Firebase Hosting).
- Set `PROD_API_URL` in `web/config.js` to your hosted backend, and add the site's URL to
  `--allow_origins` when you start the backend.

## Adding tools

Add a Python function with type hints and a docstring to `tools.py`, then add it to
`tools=[...]` in `agent.py`.

## Disclaimer

This assistant is not a doctor and does not diagnose or prescribe. For emergencies, call
your local emergency number (112 in India).
