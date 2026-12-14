# Multi-Domain Booking Agent — MVP

> ⚠️ **THIS IS A TEST SYSTEM.** Every provider, product, doctor, price and payment in this
> project is a **mock**, labelled **“TEST PROVIDER”**. Nothing is ever really booked,
> delivered, scheduled or charged, and no real payment credential is collected or stored —
> only clearly fake `MOCK-PAY-…` tokens.

One AI chat agent that handles two booking domains through a single conversation:

1. 🌸 **Flower delivery** — *“Send 12 red roses to Priya tomorrow.”*
2. 🩺 **Doctor appointments** — *“Book a cardiologist next Monday in Bengaluru.”*

Users can create, track, modify, reschedule and cancel bookings in plain language. The
doctor workflow is **strictly administrative scheduling** — the agent never gives medical
diagnosis, treatment or advice of any kind.

> **Just want to run and use it?** See **[USER_GUIDE.md](USER_GUIDE.md)** — setup, the two
> booking workflows, the Test Tools, and troubleshooting. This README covers architecture
> and API reference.

---

## Table of contents

- [Quick start](#quick-start)
- [What you get](#what-you-get)
- [Architecture](#architecture)
- [Booking safety model](#booking-safety-model)
- [AI agent](#ai-agent)
- [Environment variables](#environment-variables)
- [API reference](#api-reference)
- [Database architecture](#database-architecture)
- [Provider fault simulation](#provider-fault-simulation)
- [Testing](#testing)
- [Local development without Docker](#local-development-without-docker)
- [Project structure](#project-structure)
- [Known limitations](#known-limitations)

---

## Quick start

Requirements: Docker and Docker Compose. Nothing else.

```bash
cp .env.example .env
docker compose up -d --build
```

Database migrations run automatically before the API and worker start, and the mock
catalogues are seeded on first boot.

| Service | URL |
|---|---|
| Web app | <http://localhost:5180> |
| Backend API | <http://localhost:8000> |
| Swagger / OpenAPI docs | <http://localhost:8000/docs> |
| ReDoc | <http://localhost:8000/redoc> |
| Health check | <http://localhost:8000/healthz> |
| PostgreSQL | `localhost:5433` (user `booking`, db `booking`) |

Sign in with **any display name** — this is development-only authentication with no
password. Then try:

```
Send 12 red roses to Priya tomorrow
Book a cardiologist next Monday in Bengaluru
```

Stop everything with `docker compose down`, or `docker compose down -v` to also drop the
database volume.

> **Ports.** Postgres is published on **5433**, not 5432, so it never clashes with a local
> Postgres. Change `POSTGRES_HOST_PORT`, `API_HOST_PORT` or `WEB_HOST_PORT` in `.env` if
> any of these are taken.

---

## What you get

### Frontend
- Login with any display name (development-only auth).
- Chat interface with full message history and auto-scroll.
- **AI / Offline mode indicator** in the header.
- Typing / loading indicator while the agent works.
- Booking **confirmation cards** with an explicit Confirm button.
- Interactive option chips (pick a bouquet, doctor or slot in one tap).
- **My Bookings** panel with colour-coded status indicators.
- Track, cancel, change delivery address, reschedule appointment.
- **Test Tools** panel for provider failure simulation and manual reconciliation.
- Responsive layout for desktop, tablet and mobile.

### Backend
- FastAPI with Pydantic validation and Swagger docs.
- LangGraph conversational agent with two NLU backends and an offline fallback.
- PostgreSQL 16 with Alembic migrations.
- Mock provider gateway, isolated behind an adapter interface.
- Background reconciliation worker.
- Structured error responses with stable machine-readable codes.

---

## Architecture

```
┌──────────────┐   /api/*   ┌───────────────┐        ┌──────────────┐
│  React + TS  │──────────► │   FastAPI     │───────►│ PostgreSQL16 │
│  (nginx:80)  │            │   + LangGraph │        │              │
│  :5180       │ ◄──────────│   :8000       │◄───────│              │
└──────────────┘            └───────┬───────┘        └──────▲───────┘
                                    │                       │
                         ┌──────────▼─────────┐             │
                         │  MOCK PROVIDER     │  own DB     │
                         │  gateway           │  session ───┘
                         │  "TEST PROVIDER"   │
                         └──────────┬─────────┘
                                    │
                         ┌──────────▼─────────┐
                         │ Reconciliation     │
                         │ worker (loop)      │
                         └────────────────────┘
```

Compose services: `db` → `migrate` (runs to completion) → `api` + `worker` → `web`.
`api` waits for `migrate` to finish successfully; `web` waits for `api` to be healthy.

The mock provider writes to `provider_records` on **its own database session**, so the
vendor's state commits independently of the booking transaction. That is what makes the
“timeout after commit” scenario realistic: the vendor keeps the booking even though our
side never received the answer.

---

## Booking safety model

All ten mandatory rules are enforced in `app/services/booking_service.py` and covered by
tests.

| # | Rule | How it is enforced |
|---|---|---|
| 1 | Never book without an explicit Confirm click | The agent can only create a `pending_confirmation` row. The sole transition to `confirmed` is `POST /api/bookings/{id}/confirm`, which only the Confirm button calls. |
| 2 | Typing “yes” must not book | `confirm_attempt` is a distinct intent whose node replies with a pointer to the button. Verified by `test_typing_yes_never_creates_a_booking`. |
| 3 | Cards bound by a cryptographic hash | SHA-256 over the canonical JSON of user, domain, details, items, total and currency. Any change to any field changes the hash and invalidates the card. |
| 4 | Every approval carries an Idempotency-Key | Required header, 8–80 chars. Stored in `idempotency_records` and on the booking. |
| 5 | Repeat confirmations never duplicate | The key is claimed and committed *before* the provider call; replays return the stored result. Reusing a key for a different booking returns `409 idempotency_key_reuse`. |
| 6 | Confirmed only after provider read-back | `verify_booking()` re-reads the provider record and checks existence, status and amount before the status becomes `confirmed`. |
| 7 | Timeouts reconcile, never blind-retry | On timeout the gateway is queried **by Idempotency-Key**. A found record is adopted; otherwise the booking waits for reconciliation. |
| 8 | Unverifiable ⇒ Needs Attention | Any verification failure sets `needs_attention` with a human-readable reason and a `202` response. |
| 9 | Price change ⇒ new confirmation | The price is re-quoted at confirm time. Any difference aborts with `409 price_changed` and issues a fresh card. |
| 10 | Fake payment tokens only | `MOCK-PAY-<hex>`, generated after confirmation. No card, UPI or bank field exists anywhere in the schema or UI. |

### Booking lifecycle

```
                      ┌──────────────────────┐
   agent collects     │ pending_confirmation │ ◄── price change issues a new card
   slots  ──────────► └──────────┬───────────┘
                                 │ Confirm button (hash + Idempotency-Key)
                      ┌──────────▼───────────┐
                      │     confirming       │  key committed before provider call
                      └──────────┬───────────┘
            provider ok          │          timeout / verify failure
          ┌──────────────────────┴──────────────────────┐
┌─────────▼─────────┐                        ┌──────────▼─────────┐
│     confirmed     │                        │  needs_attention   │
└─────────┬─────────┘                        └──────────┬─────────┘
          │ cancel                       reconciliation │
┌─────────▼─────────┐                   ┌───────────────┴──────────────┐
│     cancelled     │                   │ confirmed / cancelled/ failed│
└───────────────────┘                   └──────────────────────────────┘
```

---

## AI agent

A **LangGraph** state machine, compiled per request:

```
START → understand → (router) → flower_flow | doctor_flow | track_flow | cancel_flow
                                address_flow | reschedule_flow | confirm_guard | smalltalk → END
```

Conversation state (active domain, collected slots, pending slot, stage, draft booking)
is persisted to the `langgraph_checkpoints` table, keyed by the conversation's thread id,
so a slot-filling conversation survives a restart.

### Three operating modes

| Mode | When | Behaviour |
|---|---|---|
| **Claude** | `ANTHROPIC_API_KEY` set | Anthropic Messages API with a `strict` tool for structured extraction. |
| **Groq** | `GROQ_API_KEY` set (and no Anthropic key) | Groq's OpenAI-compatible chat completions with function calling. |
| **Offline** | no key, or the model failed | Keyword/regex intent parser with natural-language date handling. |

`LLM_PROVIDER` (`auto` \| `anthropic` \| `groq` \| `offline`) overrides the choice. In
`auto`, Anthropic wins if its key is present, then Groq, then offline.

**Fallback is automatic.** Any model failure — missing key, bad key, timeout, rate limit,
malformed output, refusal — is caught, the offline parser handles the message, and the
user is told in the chat (“… switched to offline mode for this message”). The agent never
dies on a model error, and a failed model can never cause a booking.

The offline parser understands quantities (`12`, `a dozen`), flower types, specialisations,
cities, recipients, and dates like `tomorrow`, `next Monday`, `in 3 days`, `25 dec`,
`2027-01-05`.

**Safety in every mode:** the system prompt forbids medical advice and forbids treating
text as approval; `yes`/`confirm`/`go ahead` map to the `confirm_attempt` intent, which
can only point at the Confirm button.

---

## Environment variables

Copy `.env.example` to `.env`. Everything has a working default.

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `booking` | Database credentials. |
| `POSTGRES_HOST_PORT` | `5433` | Host port for Postgres. |
| `DATABASE_URL` | `postgresql+psycopg2://booking:booking@db:5432/booking` | Application database. |
| `TEST_DATABASE_URL` | `…/booking_test` | Separate database used by the test suite. |
| `AUTH_SECRET` | `change-me-dev-only-secret` | HMAC key for dev tokens. **Change it anywhere shared.** |
| `TOKEN_TTL_SECONDS` | `604800` | Token lifetime. |
| `LOG_LEVEL` | `INFO` | Backend log level. |
| `CORS_ORIGINS` | `http://localhost:5180` | Comma-separated allowed origins. |
| `LLM_PROVIDER` | `auto` | `auto` \| `anthropic` \| `groq` \| `offline`. |
| `ANTHROPIC_API_KEY` | *(empty)* | Enables Claude mode. Backend-only; never sent to the browser. |
| `LLM_MODEL` | `claude-opus-5-5` | Claude model id. |
| `GROQ_API_KEY` | *(empty)* | Enables Groq mode. Backend-only. |
| `GROQ_MODEL` | `llama-3.3-70b-versatile` | Groq model id. |
| `GROQ_BASE_URL` | `https://api.groq.com/openai/v1` | Groq endpoint. |
| `LLM_MAX_TOKENS` / `LLM_TIMEOUT_SECONDS` | `1024` / `20` | Model request limits. |
| `PROVIDER_LATENCY_MS` | `0` | Artificial mock-provider latency. |
| `CONFIRMATION_TTL_SECONDS` | `900` | How long a confirmation card stays valid. |
| `RECONCILE_GRACE_SECONDS` | `30` | How long an unknown outcome may stay unresolved before it is declared failed. |
| `WORKER_INTERVAL_SECONDS` | `10` | Reconciliation worker period. |
| `WEB_HOST_PORT` / `API_HOST_PORT` | `5180` / `8000` | Host ports. |

**Secrets never leave the backend.** API keys are read from the environment only, are
scrubbed from log output, and are asserted absent from every API response by
`test_api_key_is_never_exposed_by_any_endpoint` and `test_groq_key_is_never_exposed`.
`.env` is git-ignored.

---

## API reference

Full interactive documentation: <http://localhost:8000/docs>.

All `/api/*` routes except `POST /api/auth/login` require `Authorization: Bearer <token>`.

### Authentication
| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/auth/login` | Exchange a display name for a token (creates the user on first use). |
| `GET` | `/api/auth/me` | Current user. |

### Chat
| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/chat` | One conversational turn. May return a confirmation card; **never** confirms. |
| `GET` | `/api/chat/{conversation_id}/messages` | Message history. |

### Catalogue (mock)
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/catalogue/flowers?flower_type=` | TEST PROVIDER flower catalogue. |
| `GET` | `/api/catalogue/doctors?specialization=&city=` | TEST PROVIDER doctor directory. |

### Bookings
| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/bookings/flowers` | Create a flower **draft**; returns a confirmation card. |
| `POST` | `/api/bookings/appointments` | Create an appointment **draft**; returns a confirmation card. |
| `POST` | `/api/bookings/{id}/confirm` | **Confirm button only.** Requires `Idempotency-Key` header and the card's hash. |
| `GET` | `/api/bookings?status=` | List my bookings. |
| `GET` | `/api/bookings/{id}` | Track one booking with its full event trail. |
| `GET` | `/api/bookings/{id}/card` | Re-read the current confirmation card. |
| `POST` | `/api/bookings/{id}/cancel` | Cancel. |
| `PATCH` | `/api/bookings/{id}/address` | Change a flower delivery address. |
| `PATCH` | `/api/bookings/{id}/reschedule` | Reschedule an appointment. |
| `POST` | `/api/bookings/reconcile` | Reconcile my unverified bookings. |

### Test tools
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/test-tools/scenarios` | List fault scenarios. |
| `GET` / `PUT` | `/api/test-tools/fault` | Read / arm a fault scenario. |
| `GET` | `/api/test-tools/provider-records/{booking_id}` | Inspect the mock provider's own record and call log. |

### Health
`GET /healthz`, `GET /readyz`, `GET /` (service banner).

### Error format

```json
{
  "error": "The price changed from 1440.00 to 1800.00 INR. Please review and confirm the new total.",
  "code": "price_changed",
  "data": { "old_total": "1440.00", "new_total": "1800.00", "new_confirmation_hash": "…" }
}
```

Status codes: `200` ok · `201` draft created · `202` accepted but **unverified**
(`needs_attention`) · `400` missing Idempotency-Key · `401` unauthenticated ·
`404` not found or not yours · `409` conflict (`confirmation_hash_mismatch`,
`price_changed`, `idempotency_key_reuse`, `slot_unavailable`, …) · `422` validation ·
`502` provider rejected the operation · `503` database unavailable.

---

## Database architecture

PostgreSQL 16, managed by Alembic (`backend/alembic/versions/0001_initial_schema.py`).

| Table | Purpose |
|---|---|
| `users` | Display-name accounts (dev auth). |
| `conversations` | One chat thread per user, with a `thread_id` for checkpoints. |
| `messages` | Full chat history with role + metadata. |
| `bookings` | The booking itself: status, details JSONB, total, confirmation hash, idempotency key, provider ref, fake payment token. |
| `booking_items` | Line items (sku, quantity, unit price, line total). |
| `booking_events` | Append-only audit trail of every state change. |
| `mock_flower_providers` | TEST PROVIDER flower catalogue (9 products). |
| `mock_doctor_providers` | TEST PROVIDER doctor directory (11 doctors, 7 specialities). |
| `provider_records` | **The mock vendor's own records** — what verification reads back. |
| `provider_transactions` | Every call made to a mock provider, with request/response/error. |
| `idempotency_records` | Stored approval results keyed by `(key, scope)`. |
| `fault_settings` | Per-user armed fault scenario. |
| `langgraph_checkpoints` | Persisted agent conversation state per thread. |

Foreign keys cascade from `users` and `bookings`. Check constraints guard
`messages.role`, `bookings.domain`, non-negative totals and positive quantities.
Unique constraints cover `bookings.reference`, `bookings.idempotency_key`,
`provider_records.external_ref`, `provider_records.idempotency_key` and
`(idempotency_records.key, scope)`. Composite indexes support the hot paths
(`bookings(user_id, status)`, `messages(conversation_id, created_at)`).
Confirmation and mutation paths take `SELECT … FOR UPDATE` row locks.

### Migrations

```bash
docker compose run --rm migrate alembic upgrade head       # apply (automatic on boot)
docker compose run --rm migrate alembic downgrade -1       # roll back one
docker compose run --rm migrate alembic revision --autogenerate -m "message"
```

---

## Provider fault simulation

Open **Test Tools** in the sidebar, pick a scenario, press **Arm scenario**, then perform
the matching action. Each scenario is **one-shot** and **scoped to your own user**.

| Scenario | What the mock provider does | What the system does |
|---|---|---|
| Normal successful booking | Creates and confirms | `confirmed` after read-back verification |
| Provider timeout **before** commit | Raises a timeout, writes nothing | `needs_attention` → reconciliation finds nothing → `failed`, **no duplicate** |
| Provider timeout **after** commit | Writes the record, then raises | Reconciled **by Idempotency-Key** and adopted → `confirmed` |
| Price change | Re-quote returns +25% | `409 price_changed`, nothing placed, a **new card** must be confirmed |
| Provider verification failure | Record saved with status `unknown` | `needs_attention`; recovers to `confirmed` once the vendor settles |
| Cancellation failure | Rejects the cancel | `502 cancel_failed`, booking stays `confirmed` |
| Rescheduling failure | Rejects the change | `502 reschedule_failed`, original appointment/address intact |
| Duplicate confirmation | — | Press **Confirm** twice: the same Idempotency-Key makes the second press a no-op |

> The simulated price rise is applied to the mock catalogue and **persists**, exactly as a
> real vendor price change would. Repeated runs therefore compound it; `docker compose
> down -v` restores the seeded prices.

---

## Testing

A **separate `booking_test` database** is created automatically by the Postgres init
script, so tests never touch application data. Each test truncates every table and
re-seeds the mock catalogues.

### Backend (104 tests)

```bash
docker compose run --rm \
  -e DATABASE_URL=postgresql+psycopg2://booking:booking@db:5432/booking_test \
  api pytest -q
```

Or with the local virtualenv:

```bash
cd backend && ./.venv/bin/python -m pytest          # add --cov=app for coverage
```

| File | Tests | Covers |
|---|---|---|
| `test_auth.py` | 7 | Login, token forgery, per-user isolation, health |
| `test_booking_confirmation.py` | 14 | Draft creation, hash binding, idempotency, duplicates, verification |
| `test_provider_faults.py` | 13 | All eight fault scenarios, one-shot and per-user scoping |
| `test_chat_agent.py` | 17 | Slot filling, option chips, “yes” never books, no medical advice |
| `test_modifications.py` | 19 | Catalogue, tracking, address change, reschedule, cancel, stock |
| `test_integration.py` | 7 | End-to-end chat → card → Confirm → provider → DB, worker |
| `test_llm_fallback.py` | 8 | Claude mode, automatic fallback, key never exposed |
| `test_groq_backend.py` | 19 | Provider selection, tool-call parsing, every failure mode |

### Frontend (32 tests)

```bash
cd frontend && npm install && npm test        # vitest + Testing Library
npm run typecheck                             # strict TypeScript
```

Covers login and validation, chat messaging, the typing indicator, option chips,
confirmation-card rendering, the Confirm button (hash + Idempotency-Key, key reuse on a
double click, needs-attention, price change, stale card), My Bookings, track, cancel,
cancel failure, address modal, reschedule modal and Test Tools.

### End-to-end smoke test (45 checks against a running stack)

With the stack up, this drives the real HTTP API through both workflows, the
confirmation-safety rules and every fault scenario:

```bash
python3 scripts/smoke_test.py
```

It is dependency-free (standard library only) and prints a pass/fail line per check.

### Make targets

```bash
make up            # build + start everything
make test          # backend (in Docker) + frontend
make health        # curl /healthz
make logs          # tail all services
make clean         # stop and drop the database volume
```

### Test hermeticity

The backend suite clears `ANTHROPIC_API_KEY` / `GROQ_API_KEY` and pins
`LLM_PROVIDER=offline` before the app is imported, so **no test ever reaches a real model
provider**, even when run inside the Docker container where those keys are present.
The model backends are covered with mocked transports instead.

---

## Local development without Docker

```bash
# Database only
docker compose up -d db

# Backend
cd backend
python3 -m venv .venv && ./.venv/bin/pip install -r requirements.txt
export DATABASE_URL=postgresql+psycopg2://booking:booking@localhost:5433/booking
./.venv/bin/alembic upgrade head
./.venv/bin/uvicorn app.main:app --reload --port 8000
./.venv/bin/python -m app.worker        # in another terminal

# Frontend (Vite dev server proxies /api to :8000)
cd frontend && npm install && npm run dev
```

---

## Project structure

```
booking-agent/
├── docker-compose.yml           # db · migrate · api · worker · web
├── .env.example                 # every variable, documented
├── README.md
├── docker/postgres/
│   └── init-test-db.sh          # creates booking_test
├── backend/
│   ├── Dockerfile               # python:3.12-slim, non-root user
│   ├── requirements.txt
│   ├── alembic.ini
│   ├── alembic/
│   │   ├── env.py
│   │   └── versions/0001_initial_schema.py
│   ├── app/
│   │   ├── main.py              # FastAPI app, error handlers, startup seed
│   │   ├── config.py            # env-driven settings
│   │   ├── db.py  models.py  schemas.py  security.py  deps.py
│   │   ├── logging_config.py    # secret-scrubbing formatter
│   │   ├── worker.py            # reconciliation loop
│   │   ├── agent/
│   │   │   ├── graph.py         # LangGraph state machine
│   │   │   ├── state.py         # checkpoint persistence
│   │   │   ├── llm.py           # Anthropic backend + provider dispatcher
│   │   │   ├── groq_llm.py      # Groq backend
│   │   │   ├── offline_parser.py
│   │   │   └── dates.py
│   │   ├── providers/           # MOCK provider, isolated behind an adapter
│   │   │   ├── base.py  faults.py  mock_provider.py
│   │   ├── services/
│   │   │   ├── booking_service.py   # the safety core
│   │   │   ├── confirmation.py      # canonical hashing
│   │   │   ├── chat_service.py  seed.py  errors.py
│   │   └── routers/
│   │       └── auth.py  chat.py  bookings.py  testtools.py  health.py
│   └── tests/                   # 104 tests
└── frontend/
    ├── Dockerfile               # node build → nginx, proxies /api to the API
    ├── nginx.conf
    ├── package.json  vite.config.ts  tsconfig.json
    └── src/
        ├── App.tsx  api.ts  types.ts  styles.css
        ├── components/          # Login, ChatPanel, MessageBubble,
        │                        # ConfirmationCardView, BookingsPanel,
        │                        # TestTools, ModeIndicator, StatusBadge, Modal
        └── test/                # 32 tests
```

---

## Known limitations

These are deliberate MVP boundaries, not defects.

1. **Everything is mocked.** No real florist, clinic, payment processor or notification
   is ever contacted. `provider_records` *is* the “external system”.
2. **Development-only authentication.** Any display name logs you in; there are no
   passwords, email verification, refresh tokens or rate limiting on login. Tokens are
   HMAC-signed so they cannot be forged, but this is not production auth.
3. **No real payments.** Only `MOCK-PAY-…` tokens. There is no card/UPI field anywhere,
   by design.
4. **Agent intent coverage is bounded.** Offline mode is keyword-driven, so unusual
   phrasing may need a follow-up question. Claude/Groq mode handles far more variation.
5. **No streaming.** Chat replies arrive as a single response; the UI shows a typing
   indicator rather than token-by-token output.
6. **Single conversation per session.** The UI keeps one active conversation; the backend
   supports many but offers no conversation switcher.
7. **No timezone handling.** All dates are naive calendar dates interpreted in UTC.
8. **Reconciliation is poll-based**, every `WORKER_INTERVAL_SECONDS`, with no exponential
   backoff or dead-letter queue.
9. **Slot availability is per-user.** The mock doctor directory prevents *you* from
   double-booking a slot, but does not model global capacity across users.
10. **No browser end-to-end tests.** Frontend coverage is component/integration level
    (Vitest + Testing Library) with a mocked `fetch`; there is no Playwright/Cypress suite.
11. **Observability is basic** — structured stdout logging only, no metrics or tracing.
12. **The Groq key currently in `.env` is rejected by Groq** (see the note below), so the
    app runs in offline mode until a valid key is supplied.

### A note on the supplied API key

The key originally supplied was a **Groq** key (`gsk_…`), not an Anthropic key, so it
cannot drive the Anthropic integration. Groq support was added as a second backend so the
key can be used directly — but Groq's API rejects this particular key with
`invalid_api_key`, so it appears to be revoked or tied to a different account.

The system handles this exactly as designed: the failure is caught, the offline parser
takes over, and the user is told in the chat. Drop a valid key into `GROQ_API_KEY` (or an
`ANTHROPIC_API_KEY`) and restart — AI mode activates with no code change.
