# Day 1 — General-Purpose, Domain-Independent Agentic AI System

A reusable Agentic AI **core** (`backend/src/booking_agent/core/`)
that understands requests, reasons, collects missing information,
selects tools, executes them (with a real approval/policy gate,
timeouts, and retries), and verifies results — with **no business-domain
assumptions in the core at all**. Business domains are *configurations*
plugged into that core, not separate agent implementations: adding the
4th domain (food) required one new file and one line in a registry,
zero changes to the core.

Built on the **OpenAI Agents SDK** with its **LiteLLM** model
extension, so it works with **any LLM provider** (Anthropic, OpenAI,
Google Gemini, Groq, Azure OpenAI, Cohere, Mistral, and more) by
changing one environment variable — no code change. Runnable from the
**terminal**, the **web** (React frontend), **mobile** (the same
frontend, installable as a Progressive Web App), or a **Docker
container** (any of the above):

| Domain key | Use case | Tools |
|---|---|---|
| `clinic` (default) | Interactive Clinic Appointment Agent | `search_clinics` (real, OpenStreetMap), `get_doctors`, `check_appointment_availability`, `book_appointment`, `get_appointment_details`, + optional real `get_calendly_booking_links` |
| `hotel` | Weather-Based Hotel Booking Agent | `search_hotels` (real, OpenStreetMap), `get_weather` (real, Open-Meteo), `check_room_availability`, `book_hotel`, `get_booking_details` |
| `florist` | Florist Order Booking Agent | `search_florists` (real, OpenStreetMap), `get_bouquets`, `check_delivery_slot`, `place_order`, `get_order_details` |
| `food` | Food Order Booking Agent (added to prove domain independence) | `search_restaurants` (real, OpenStreetMap), `get_menu_item`, `check_delivery_slot`, `place_order`, `get_order_details` |

**No fabricated demo data**: finding a real clinic/hotel/florist and
checking real live weather use genuinely free, keyless public APIs
(OpenStreetMap, Open-Meteo) — verified against the real internet, not
just unit-tested (see `docs/Test_Cases_and_Results.md`). Where no free
API exists anywhere (a specific business's doctor roster, bouquet
catalog, product inventory, room/slot availability, or actually
placing a booking), the agent uses a disclosed, rule-based simulation
— generic role placeholders, never an invented name or price — rather
than hiding that limitation. See `docs/Architecture_Design.md`'s
Integration Layer section for exactly what's real vs. simulated, and
why.

The agent demonstrates the full Agentic AI lifecycle (not just a
chatbot): intent understanding, missing-information detection,
multi-turn conversation state, tool selection and execution, human
approval before any consequential action (enforced in code via a
generic Policy Engine, not just prompted), and result verification.
See `docs/Architecture_Design.md` for the full layered breakdown (Core
Agent, Context Manager, Tool Registry, Policy Engine, Domain
Configuration, Integration Layer).

The agent is **multilingual**: it always replies in whichever language
the user writes in (an explicit instruction injected into every
domain's system prompt), and the code-level approval guardrail
recognizes "yes"/"no" across several common languages, not just
English, so it isn't English-only at the one point where it's a
security check, not just LLM judgment (see `core/agent.py`'s
`_MULTILINGUAL_INSTRUCTION`/`_APPROVE_WORDS`/`_REJECT_WORDS`). The web
UI's mic (speech-to-text) and spoken replies (text-to-speech) have a
language picker (English, Español, Français, Deutsch, हिन्दी,
Português, Italiano, 中文, العربية, 日本語) so the browser's native
Speech APIs — free, no extra API key — match the conversation
language; typed chat has no such limit, since that goes straight to
the LLM. No paid translation service is used anywhere.

Test with any free-tier LLM provider by setting `LLM_MODEL` — `groq/llama-3.3-70b-versatile`
(Groq, free tier, fast) or `openai/gpt-5` (OpenAI/ChatGPT) both work
with zero code changes; see `backend/.env.example`.

**Want it fully on-premises/offline instead, still with real LLM
reasoning?** `docker compose up --build` also starts a local
[Ollama](https://ollama.com) service and points the agent at it
(`LLM_MODEL=ollama_chat/llama3.2:1b`) — no API key, no cloud call at
all. **Disclosed honestly** (see `docs/Known_Limitations.md`): the
default 1B model is real but too small to reliably use the tools —
try a larger one (`OLLAMA_MODEL=llama3.1:8b`) for actual booking
behavior.

**No API key at all, and don't need real reasoning?** Run any domain with `--no-llm`:
```bash
cd backend && python cli.py --domain clinic --no-llm
```
This swaps the LLM-backed reasoning for a deterministic, free,
fully-offline rule-based wizard (`core/rule_based_agent.py`) that
reuses the exact same tools, policy engine, and approval guardrail —
it just asks one fixed question at a time instead of understanding
free text. See "LLM-free mode" in `docs/Architecture_Design.md` for
exactly what this trades away.

The web API also includes opt-in production hardening: API-key
authentication, per-key/IP rate limiting, CORS restricted to a
configurable allow-list, TTL/capacity-bounded sessions, security
response headers, structured JSON audit logging, and a `/healthz`
liveness endpoint — see `docs/Security_Considerations.md` and
`docs/Operational_Playbook.md` for exactly what each control does and
does not cover, including what is still required before a real
enterprise or clinical (patient-data) deployment.

## Repository layout

```
backend/    Python agent core + FastAPI backend + CLI + tests
frontend/   React + Vite chat UI
web/        Built frontend output (web/dist/), generated by `npm run build`
docs/       Architecture, framework justification, workflow, security, etc.
```

## Quick start — CLI

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # set LLM_MODEL (e.g. anthropic/claude-sonnet-5-5, openai/gpt-5, gemini/...) and its API key

python cli.py                     # defaults to the clinic domain
python cli.py --domain hotel      # Weather-Based Hotel Booking Agent
python cli.py --domain florist    # Florist Order Booking Agent
```

## Quick start — web frontend (React + Vite / FastAPI)

- **Backend**: `backend/src/booking_agent/web.py`, a FastAPI app
  exposing the same `core.agent.Agent` core over HTTP.
- **Frontend**: `frontend/`, a React + Vite single-page app (chat UI +
  a live booking-state panel), with no backend logic of its own.

Development (frontend and backend as separate processes, frontend
proxies `/api/*` to the backend):

```bash
# terminal 1 — backend
cd backend
pip install -r requirements.txt
cp .env.example .env   # set LLM_MODEL and its API key
python webapp.py                       # http://127.0.0.1:8000

# terminal 2 — frontend
cd frontend
npm install
npm run dev                            # http://127.0.0.1:5173
```

Production-style (single process serves both):

```bash
cd frontend && npm install && npm run build && cd ..   # builds to web/dist/
cd backend && python webapp.py                          # serves API + built UI on :8000
```

Open the URL, pick a use case from the dropdown, click **Start
conversation**, and chat. A side panel shows the agent's live
structured booking state (collected slots, missing fields,
availability/confirmation/booking status) as you go — useful for
verifying missing-field detection and the confirm-before-book
guardrail during testing.

## Mobile

The same React app is installable as a Progressive Web App: open the
web frontend's URL in a phone's browser (Chrome/Android or
Safari/iOS) and use "Add to Home Screen" / "Install app". This is
powered by `vite-plugin-pwa` (`frontend/vite.config.js`), which adds a
web app manifest and a service worker to the regular `npm run build`
output — no separate native app or codebase. See
docs/Architecture_Design.md for how it works and
docs/Known_Limitations.md for what was/wasn't verified (the generated
assets were confirmed served correctly; an actual on-device install
was not performed in this environment).

## Docker (one container runs both the React frontend and the FastAPI backend)

```bash
# Easiest — frontend + backend together, via docker-compose.yml:
cp backend/.env.example backend/.env    # then set LLM_MODEL + that provider's key
docker compose up --build               # http://127.0.0.1:8010 — UI and API both

# Or manually:
docker build -t booking-agent .
docker run -it --rm --env-file backend/.env booking-agent --domain hotel          # CLI only

docker run --rm --env-file backend/.env -p 8000:8000 --entrypoint python \
  booking-agent webapp.py --host 0.0.0.0 --port 8000                              # frontend + backend
```

`docker-compose.yml` actually starts **three** services: `booking-agent`
(the app, on host port 8010), and `ollama` + `ollama-pull` (a local,
free, no-API-key LLM — see the on-premises note above). To use a
different local model than the default `llama3.2:1b`, set
`OLLAMA_MODEL=<model>` in a **repo-root** `.env` file (not
`backend/.env`) — Compose's own `${OLLAMA_MODEL:-...}` substitution in
`docker-compose.yml` only reads the root `.env`, while `backend/.env`
only becomes the `booking-agent` container's *runtime* environment via
`env_file:`. After changing either, `docker compose up -d --build` is
required to actually pick up code or model changes — `docker compose
restart` reuses the existing image/container as-is.

## Tests

```bash
cd backend
pytest -q                               # 71 tests, no live API key required
ruff check src cli.py webapp.py tests

cd ../frontend && npm install && npx oxlint   # frontend lint
```

The agent was also run against two real providers (Anthropic, OpenAI)
with placeholder keys in this environment to confirm the LiteLLM
integration itself is genuine — see docs/Test_Cases_and_Results.md.

## Documentation

See `docs/` for architecture, framework selection and justification,
the agent workflow, tool/API integration, configuration, test results,
security considerations, and known limitations. See
`docs/Operational_Playbook.md` for the enterprise operations runbook —
deployment, secrets/key rotation, monitoring/alerting gaps, capacity,
and incident-response procedures, including an honest readiness
scorecard of what is and isn't production-ready today.
