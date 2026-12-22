# BookBot — Agentic AI Booking Assistant

Day 1 · AI Training project. An agent built on the **Anthropic Claude SDK** that takes a
customer from a natural-language request to a **verified, confirmed booking**:

- **Clinic appointments** (find a doctor by symptom/specialty, check live slots, book)
- **Florist orders** (bouquets/plants for delivery or pickup) and **flower-workshop class bookings**

Stack: **React (Vite)** frontend · **Django + Django REST Framework** backend ·
**Claude Opus 5.5** via the official `anthropic` Python SDK (Messages API + tool use).

---

## What makes it agentic (not just a chatbot)

| Capability | How it is implemented |
|---|---|
| Natural-language understanding & intent detection | Claude interprets the request and records `intent`, collected and missing fields through the `update_task_state` tool (shown live in the UI). |
| Decision-making & multi-step reasoning | A **reason → act → observe loop** ([src/agent/orchestrator.py](src/agent/orchestrator.py)): each step, Claude picks tools, reads their results and re-plans until it can answer. Adaptive thinking is on; reasoning summaries appear in the trace. |
| Follow-up questions | The system prompt lists the details each booking needs; Claude asks for all missing ones in one message. Tool-side validation sends invalid or missing fields back to the model. |
| Tool calling against live data | 11 tools call the provider service layer for real-time availability, stock, seats and prices ([src/tools/](src/tools/)). |
| Validated execution | Bookings are **two-phase**: `prepare_*` validates and places a hold → the user confirms in a later message → `confirm_booking` executes it. |
| Execution verification | After confirming, the booking is **re-read from the provider and compared** with what the user approved. A mismatch triggers a compensating cancel. The final reply is scanned for booking references that were never issued. |
| Context & multi-turn state | The full Claude message history (thinking, tool_use, tool_result) plus task state, pending holds and verified bookings are kept in an append-only record per session ([src/agent/state.py](src/agent/state.py)). |
| Guardrails & error handling | Input sanitisation, strict tool schemas plus Pydantic validation, a human-in-the-loop confirmation gate, limits on iterations and tool calls, retry with backoff for transient outages (idempotent tools only), handling for refusals and truncated output, PII masking in logs, a privacy rule for other sessions' bookings, and per-session locking. |

---

## Architecture

```
 React (Vite)  ──POST /api/chat──►  Django REST  ──►  BookingAgent (agent loop)
   chat UI                          chat app            │   ▲
   agent panel: task state,         (session lease,     │   │ tool_result (JSON)
   pending confirmation,             persistence)       ▼   │
   verified bookings, trace                          Claude (Messages API, tool use)
                                                        │ tool_use
                                                        ▼
                                    ToolRegistry.execute: validate → guard → run → retry
                                                        │
                                                        ▼
                                    Provider services (mock clinic + florist APIs)
                                    hold → confirm protocol, business rules, fault injection
                                                        │
                                                        ▼
                                                  SQLite (Django ORM)
```

```
src/
  manage.py
  backend/                Django project
    settings.py           env-driven config (.env), DRF, CORS, PII-masking logging
    bookings/             mock provider domain: models, services/, REST endpoints, seed data
      services/           clinic_service, florist_service, faults (outage simulation)
    chat/                 ChatSession model, /api/chat endpoint, session lease
  agent/                  orchestrator (loop), llm_client (Claude SDK), prompts, state, config
  tools/                  tool specs (JSON schema + Pydantic input models) and handlers, registry/executor
  guardrails/             input_guard, tool_guard (confirmation gate), verification
  utils/                  env helpers, error hierarchy, PII masking
frontend/                 React app (ChatWindow, AgentPanel, TraceView, useChat hook)
tests/                    pytest suite (scripted fake Claude, no network)
```

### Tools exposed to Claude

| Tool | Purpose | Side effects |
|---|---|---|
| `update_task_state` | Record intent, collected and missing fields, and the next step | session state only |
| `search_clinics` | Clinics and doctors by specialty/city | read |
| `get_doctor_availability` | Free slots for a doctor on a date | read |
| `prepare_appointment` | Validate and **hold** a slot, return a summary and a confirmation token | hold (expires after 15 min) |
| `search_florist_catalog` | Products (price, stock) or workshops (sessions, seats) | read |
| `get_class_sessions` | Upcoming sessions with seats left | read |
| `prepare_florist_order` | Validate and hold stock; total includes the delivery fee | hold |
| `prepare_class_booking` | Validate and hold seats | hold |
| `confirm_booking` | Execute a held booking, then **verify** it | booking |
| `cancel_pending_booking` | Release a hold | release |
| `get_booking_status` | Look up a reference (full details only for this session's bookings) | read |

### Guardrails in detail

- **Confirmation gate** ([src/guardrails/tool_guard.py](src/guardrails/tool_guard.py)): `confirm_booking` is rejected unless the token was issued in this conversation, **in an earlier turn** (so the user replied after seeing the summary), and the hold has not expired. Claude cannot prepare and confirm in one turn, even if told to.
- **Input validation**: strict JSON schemas (`strict: true`) plus Pydantic models (phone, email, name, date, quantity and seat checks; delivery needs an address). Invalid input goes back to Claude as a structured `validation_error`, and Claude asks the user for a correction.
- **Provider failures**: transient outages are retried with exponential backoff **only for idempotent tools**. Holds are never retried automatically, so a timeout can't create a duplicate. Persistent failures come back as `retryable` errors, and the prompt tells Claude to say honestly that nothing was booked.
- **Loop safety**: at most 10 model calls and 20 tool calls per user message (configurable). Responses with `refusal` or `max_tokens` are handled without running partial tool calls.
- **Reply verification**: any `APT-/FLR-/CLS-` reference in the reply that the system did not issue or look up is flagged and corrected.
- **Privacy**: logs mask phone numbers and emails; the public booking lookup redacts contact details; confirmation tokens and raw model history never reach the browser.

---

## Setup

Prerequisites: Python 3.10+, Node 18+.

### 1. Credentials (never commit them)

Either sign in once with the Anthropic CLI (no key to manage):

```bash
ant auth login
```

…or put an API key in a git-ignored `.env` file at the repo root:

```bash
cp .env.example .env
# edit .env: ANTHROPIC_API_KEY=sk-ant-...   and set DJANGO_SECRET_KEY
```

The SDK reads credentials from the environment; the code never contains a key. All tunables
(model, effort, limits, hold duration, simulated outages) are documented in
[.env.example](.env.example).

### 2. Backend

```bash
python3 -m venv .venv            # if ensurepip is missing: python3 -m venv --without-pip .venv
                                 #   then: pip --python .venv/bin/python install pip
.venv/bin/pip install -r requirements-dev.txt
cd src
../.venv/bin/python manage.py migrate        # creates SQLite DB and seeds mock clinics/florist data
../.venv/bin/python manage.py runserver 127.0.0.1:8000
```

### 3. Frontend

```bash
cd frontend
npm install
npm run dev                       # http://localhost:5173 (proxies /api to Django)
```

### 4. Tests

```bash
.venv/bin/python -m pytest        # 73 tests, no network or API key needed
```

The suite uses a **scripted fake Claude** ([tests/helpers/fake_llm.py](tests/helpers/fake_llm.py))
so agent flows are deterministic and free to run:

| Area | Covered in |
|---|---|
| Successful bookings (clinic over 3 turns, florist delivery) | `test_agent_flows.py` |
| Missing information (follow-up questions, missing delivery address) | `test_agent_flows.py` |
| Invalid inputs (bad phone/email, past dates, unknown ids, bad references, unknown tool, invented token) | `test_agent_flows.py` |
| API failures (transient retry, persistent outage, no retry on holds, outage during confirm, Claude outage, missing credentials, unexpected exception) | `test_agent_flows.py`, `test_llm_client.py`, `test_api.py` |
| Guardrails & verification (same-turn confirm blocked, hallucinated reference, verification mismatch → compensation, refusal, truncation, iteration and tool budgets, input limits, privacy) | `test_agent_flows.py`, `test_guardrails.py` |
| Provider business rules (slots, double booking, hold expiry, stock, seats, restock) | `test_services.py` |
| REST API (sessions, 503/422/409/404, PII redaction) | `test_api.py` |

To try outages by hand, set `MOCK_API_FAILURE_RATE=0.3` in `.env` and restart Django.

---

## API

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/chat/` | `{session_id?, message}` → `{session_id, reply, steps[], task_state, pending_confirmations[], bookings[], error, usage}`. 503 if the AI service is unavailable, 422 if a guardrail rejects the input, 409 if a turn is already running. |
| `GET` | `/api/chat/sessions/<id>/` | Transcript and agent state for reloading the page |
| `GET` | `/api/clinics/?specialty=&city=` | Clinics, doctors, specialties |
| `GET` | `/api/doctors/<id>/availability/?date=YYYY-MM-DD` | Live free slots |
| `GET` | `/api/florist/catalog/?kind=product\|class&q=` | Products or workshops |
| `GET` | `/api/bookings/<reference>/` | Booking status (contact details redacted) |
| `GET` | `/api/health/` | Liveness |

---

## Design notes

- **Model & request settings**: `claude-opus-5-5`, adaptive thinking with summarized display (feeds the trace view), explicit `effort` (default `medium`, which is Opus 5.5's default, set explicitly so it is visible), prompt caching (stable system prompt and tool list first, today's date in a separate block), and server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`; set `CLAUDE_FALLBACKS=off` to disable).
- **Why a hand-written loop instead of the SDK tool runner or Managed Agents**: the booking flow needs a human-in-the-loop gate, per-call logging and tracing, and conditional execution inside our own Django process with our own database. A manual Messages-API loop gives full control over these. Managed Agents (Anthropic-hosted loop and sandbox) would be an alternative if hosting the loop yourself is not a requirement.
- **Append-only history**: earlier messages are never edited, which keeps prompt caching effective and replayed thinking blocks valid.
- **Mock providers**: the services implement realistic rules (working hours, 30-minute slots, 60-day booking window, holds that expire, same-day florist cutoff at 14:00, stock and seat capacity, idempotent confirm). To use real booking APIs, replace `backend/bookings/services/*`; tools and agent stay unchanged.
- **Production notes**: replace SQLite with Postgres, add authentication to the chat endpoint, run behind a real WSGI/ASGI server, and consider streaming responses to the UI.
