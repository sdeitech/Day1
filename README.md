# Agentic AI Booking Agent: CareWell Clinic & Bloom Florist

One AI agent that books doctor appointments for **CareWell Clinic** and takes delivery orders for **Bloom Florist**. It chats in natural language and calls typed backend tools through the OpenAI Responses API. PostgreSQL is the source of truth for every slot, stock level, price and confirmation number.

```
Agentic Booking System/
├── backend/    Express + TypeScript (strict) + Prisma/PostgreSQL + OpenAI Responses API + Zod + Vitest
└── frontend/   React 19 + Vite + TypeScript chat UI (+ Vitest/Testing Library)
```

---

## Quick start

Prerequisites: **Node.js ≥ 20.19** (tested on Node 24) and npm.

```bash
# 1. Backend
cd backend
npm install
cp .env.example .env              # optionally set OPENAI_API_KEY

# 2. Database: start a local PostgreSQL (separate terminal, keep it running)
npm run db:local                  # embedded PostgreSQL on localhost:55432; creates booking_dev + booking_test

# 3. Schema + demo data
npx prisma migrate deploy         # applies migrations (use `npm run db:migrate` while developing the schema)
npm run db:generate               # generates the Prisma client into src/generated
npm run db:seed                   # loads MOCK doctors and flowers (isDemo = true)

# 4. Run the API
npm run dev                       # http://localhost:4100/api

# 5. Frontend (another terminal)
cd ../frontend
npm install
npm run dev                       # http://localhost:5173  (proxies /api -> localhost:4100)
```

**Already have PostgreSQL?** Skip `npm run db:local`. Create two databases, then point `DATABASE_URL` and `TEST_DATABASE_URL` in `backend/.env` at them.

**npm install scripts:** some npm setups require approving dependency install scripts. If `npm install` reports blocked scripts, run `npm install-scripts approve @embedded-postgres/linux-x64 @prisma/engines esbuild prisma` and then `npm rebuild`. The approvals are recorded in `backend/package.json` under `allowScripts`. On macOS/Windows, embedded-postgres installs the matching platform package.

### AI modes

| `AI_MODE` | Behaviour |
|---|---|
| `auto` (default) | Uses OpenAI if `OPENAI_API_KEY` is set, otherwise the local mock |
| `openai` | OpenAI Responses API with function calling (`OPENAI_MODEL`, default `gpt-5-mini`) |
| `mock` | **Local mock AI**: a deterministic, rule-based agent that runs the *same* tool loop and backend tools, with no network calls |

The UI shows a **"Mock AI (local)"** badge and banner in mock mode. In **`DEMO_MODE`** (on by default), the UI also shows a "Demo data" badge, and every booking and order is labelled as demo:
- reference numbers start with `DEMO-` (`DEMO-CW-…`, `DEMO-BF-…`);
- records have `isDemo = true`;
- each confirmation states that nothing real was booked.

The mock understands plain phrasing. Try:

- `I'd like to book a cardiologist next Monday` → `10:30am` → `My name is Jane Doe, phone +1 555 010 2030` → `yes`
- `What flowers do you have?` → `12 red roses and 3 white lilies` → `My name is Alex Kim, phone 555 222 3333. Recipient is Sam Kim, address: 12 Garden Lane, Springfield, 62704. Deliver tomorrow afternoon. Card says: Happy birthday!` → `yes`
- `Track appointment DEMO-CW-XXXXXX, phone 555 010 2030`, or `Cancel order DEMO-BF-XXXXXX, phone 555 222 3333`

---

## Architecture

```
React chat UI ──REST──► Express routes ─► controllers ─► services ─► Prisma ─► PostgreSQL
                              │                              ▲
                              └─► BookingAgent ──► LLMProvider (OpenAI Responses API | Mock)
                                       │                ▲
                                       ▼                │ function_call / function_call_output
                                  ToolRegistry ─ Zod-validated tools ─► services (same as REST)
```

```
backend/
├── prisma/
│   ├── schema.prisma          models, enums, relations, indexes, unique constraints
│   ├── migrations/            SQL migrations (+ hand-written CHECK constraints)
│   ├── mock-data/             MOCK doctors & flowers (development/test only)
│   └── seed.ts                idempotent mock seed; refuses to run in production
├── scripts/local-db.ts        embedded PostgreSQL for local dev/tests
├── src/
│   ├── agents/                booking-agent (tool loop), llm-provider (OpenAI), mock-provider, system-prompt
│   ├── config/                env (Zod-validated), database (Prisma + pg adapter), openai, logger (PII-redacting)
│   ├── tools/                 clinic/florist/common tool definitions, registry, types
│   ├── services/              clinic, florist, pending-action (confirmation gate), conversation, idempotency
│   ├── controllers/  routes/  REST layer
│   ├── validation/            Zod schemas shared by REST and tools
│   ├── middleware/            validate, idempotency, error handler, request id
│   ├── utils/                 errors, time, money, phone, codes
│   └── generated/prisma/      generated client (git-ignored)
└── tests/                     unit + integration tests (real PostgreSQL test DB)
```

### How the agent works

1. `POST /api/chat/messages` stores the user message and loads recent history. The history includes earlier tool calls and their results, so context carries across turns.
2. The agent calls `client.responses.create({ model, instructions, input, tools })`. The tools are JSON Schemas generated from the Zod schemas (`z.toJSONSchema`).
3. For each `function_call` in `response.output`, the **ToolRegistry**:
   - checks the tool name against an allow-list;
   - parses the arguments and validates them with Zod;
   - runs a typed service function;
   - returns `{ ok, data | error }`.

   The result goes back to the model as a `function_call_output`. Multiple calls per step are supported. The loop is bounded (`AGENT_MAX_TOOL_STEPS`).
4. When the model replies without tool calls, the reply is checked and saved. Every reference or order number in it must exist in the database; otherwise the reply is replaced. The turn returns the reply plus any pending summary or confirmation for the UI.

The model can only call these 16 tools. There is no SQL, shell or HTTP tool.

| Clinic | Florist | Common |
|---|---|---|
| `list_specializations`, `list_doctors`, `check_doctor_availability`, `prepare_appointment_booking`, `track_appointment`, `prepare_appointment_reschedule`, `prepare_appointment_cancellation` | `list_flowers`, `check_flower_inventory`, `calculate_order_quote`, `get_delivery_options`, `prepare_florist_order`, `track_florist_order`, `prepare_order_cancellation` | `confirm_pending_action`, `discard_pending_action` |

### Confirmation is enforced by the server, not the prompt

Every booking, reschedule, cancellation and order takes two steps:

1. **`prepare_*`**: validates against live data (slot free, stock available, delivery window valid), calculates prices on the backend, and stores a `PendingAction` with a display summary. **Nothing is booked yet.**
2. **Confirm** happens in one of two ways:
   - The user clicks **Confirm** in the UI: `POST /api/chat/conversations/:id/actions/:actionId/confirm`.
   - The user replies "yes", and the model calls `confirm_pending_action`. The server accepts that only if:
     - the summary was created *before* the user's latest message (so the model can't prepare and confirm in the same turn), **and**
     - that message is an explicit affirmative ("yes", "confirm", "go ahead"…; "yes but change…" is rejected).

Confirmation is safe to repeat:
- A conditional status change (`PENDING → PROCESSING`) means only one confirmation can execute.
- The action id doubles as the booking's idempotency key.
- Double-clicks return the original result.

Summaries expire after `PENDING_ACTION_TTL_MINUTES`, so availability is always rechecked.

---

## Business rules → implementation

| Rule | How |
|---|---|
| Never book without confirmation | `PendingAction` two-step flow + server-side guard in `confirm_pending_action` (`src/tools/common.tools.ts`) |
| No double-booking | Slot recheck inside a transaction **and** `UNIQUE` `Appointment.doctorSlotKey` (doctor+time, NULL once cancelled) and `patientSlotKey` (patient+time). Tested with 6 concurrent requests for the same slot: exactly one wins |
| Never oversell | Per-line conditional `UPDATE … SET stock = stock - n WHERE stock >= n` inside one transaction; any shortage rolls back the whole order. A DB `CHECK (stockQuantity >= 0)` is the backstop. Tested with 8 concurrent buyers |
| Backend pricing | `FloristService.quote` recalculates from DB prices in integer cents; the DB enforces `total = subtotal + fee` and `lineTotal = qty × unitPrice` with CHECK constraints |
| Transactions | `prisma.$transaction` for booking, reschedule, cancel, order and order cancel (stock restored exactly once) |
| Zod validation | Env, REST bodies/queries/params and every tool argument |
| Idempotency | REST create endpoints require an `Idempotency-Key` header: the stored response is replayed, and the same key with a different body gets 422. The service layer adds a `UNIQUE idempotencyKey` for race safety; agent confirmations use the action id |
| Errors | Typed `AppError` codes (e.g. `SLOT_UNAVAILABLE`, `INSUFFICIENT_STOCK`, `AI_PROVIDER_ERROR`, `DATABASE_ERROR`), a consistent JSON error shape, no stack traces or upstream messages leaked |
| Protect secrets & PII | The OpenAI key stays on the server (the UI goes through the Vite proxy). Logs redact phone, email, patient/customer data and tool arguments. Responses mask phone and email. Looking up a booking needs reference **and** phone, with the same error either way so codes can't be enumerated |
| No arbitrary SQL/shell | The model can only reach the fixed tool allow-list above; all DB access goes through Prisma services |

---

## REST API

Base URL: `http://localhost:4100/api`. Errors have the shape `{ "error": { "code", "message", "details?" } }`.

| Method & path | Description |
|---|---|
| `GET /health` | DB status, AI mode, demo mode, timezone |
| **Chat** | |
| `POST /chat/messages` | `{ message, conversationId? }` → `{ conversationId, message, pendingAction, confirmation, toolCalls, aiMode }` (rate-limited to 30/min/IP) |
| `POST /chat/conversations` | Create an empty conversation |
| `GET /chat/conversations/:id` | Transcript (user/assistant messages) + active pending action |
| `POST /chat/conversations/:id/actions/:actionId/confirm` | Execute a pending booking/order (explicit user action) |
| `POST /chat/conversations/:id/actions/:actionId/discard` | Discard a pending summary |
| **Clinic** | |
| `GET /clinic/specializations` | Specializations with doctor counts |
| `GET /clinic/doctors?specialization=&search=` | Active doctors |
| `GET /clinic/doctors/:doctorId` | One doctor |
| `GET /clinic/doctors/:doctorId/availability?date=YYYY-MM-DD` | Real-time free slots |
| `POST /clinic/appointments` | Book directly. **Requires `Idempotency-Key`.** Body: `{ doctorId, startsAt: "YYYY-MM-DDTHH:mm", patient: { fullName, phone, email?, dateOfBirth? }, reason? }` |
| `GET /clinic/appointments/:referenceCode?phone=` | Track |
| `POST /clinic/appointments/reschedule` | `{ referenceCode, phone, newStartsAt }` |
| `POST /clinic/appointments/cancel` | `{ referenceCode, phone, reason? }` |
| **Florist** | |
| `GET /florist/flowers?search=&category=` | Catalogue with prices and stock |
| `GET /florist/delivery-options` | Delivery windows |
| `POST /florist/quote` | `{ items: [{ flower, quantity }] }` → backend-calculated totals |
| `POST /florist/orders` | Place directly. **Requires `Idempotency-Key`.** Body: `{ items, customer: { fullName, phone, email? }, recipient: { name, phone? }, address: { line1, line2?, city, postalCode, instructions? }, deliveryDate, deliveryWindow: MORNING\|AFTERNOON\|EVENING, giftMessage? }` |
| `GET /florist/orders/:orderNumber?phone=` | Track |
| `POST /florist/orders/cancel` | `{ orderNumber, phone }` (restores stock) |

The direct REST create, reschedule and cancel endpoints are for a client that has already shown its user the details; submitting the request is that user's confirmation. The AI agent never uses them: everything it does goes through the confirmation gate.

---

## Environment variables (`backend/.env`)

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `development` / `test` / `production` |
| `PORT` | `4100` | API port |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated allowed origins |
| `LOG_LEVEL` | `info` | pino log level |
| `DATABASE_URL` | local embedded DB | PostgreSQL connection string |
| `TEST_DATABASE_URL` | local `booking_test` | Used by `npm test` (wiped on every test; must differ from `DATABASE_URL`) |
| `LOCAL_DB_PORT` / `LOCAL_DB_USER` / `LOCAL_DB_PASSWORD` | `55432` / `booking` / `booking_dev_password` | For `npm run db:local` |
| `AI_MODE` | `auto` | `auto` / `openai` / `mock` |
| `OPENAI_API_KEY` | (empty) | Secret. Server-side only |
| `OPENAI_MODEL` | `gpt-5-mini` | Any Responses-API model with function calling |
| `OPENAI_TIMEOUT_MS` | `45000` | Per-request timeout (SDK retries twice) |
| `AGENT_MAX_TOOL_STEPS` | `8` | Max model↔tool round trips per message |
| `AGENT_HISTORY_LIMIT` | `40` | Stored messages sent as context |
| `PENDING_ACTION_TTL_MINUTES` | `15` | Summary validity before re-preparing |
| `FLORIST_DELIVERY_FEE_CENTS` | `999` | Delivery fee |
| `FLORIST_FREE_DELIVERY_THRESHOLD_CENTS` | `7500` | Free delivery at/above this subtotal |
| `CURRENCY` | `USD` | Display currency |
| `BUSINESS_TIMEZONE` | `UTC` | IANA zone used for "today" and "now" |
| `DEMO_MODE` | `true` | Marks bookings/orders as demo (`DEMO-` prefixes, `isDemo`) |

Frontend (`frontend/.env`, optional): `VITE_BACKEND_URL` (proxy target, default `http://localhost:4100`) and `VITE_API_BASE_URL` (call the API directly, e.g. for production builds; add that origin to `CORS_ORIGINS`).

---

## Database

The main models:
- **Clinic:** `Specialization`, `Doctor`, `DoctorAvailability` (weekly hours), `DoctorTimeOff`, `Patient`, `Appointment`
- **Florist:** `Flower`, `Customer`, `DeliveryAddress`, `FloristOrder`, `FloristOrderItem`
- **Agent:** `Conversation`, `ConversationMessage`, `PendingAction`
- **API:** `IdempotencyRecord`

Enums: `AppointmentStatus`, `OrderStatus`, `DeliveryWindow`, `PendingActionStatus`, `PendingActionType`, `MessageRole`, `BusinessType`.

**Time convention:** both businesses operate in `BUSINESS_TIMEZONE`. Local wall-clock times are stored as if they were UTC (10:30 local → `…T10:30:00Z`), and the API exchanges them as `YYYY-MM-DDTHH:mm`. This keeps slot maths free of DST errors; only "now" is converted.

**Mock data:**
- lives only in `prisma/mock-data/`;
- is loaded by `npm run db:seed`;
- is flagged `isDemo = true`;
- is never loaded into a production database (the seed refuses unless `ALLOW_MOCK_SEED=true`).

For production, insert real doctors, schedules and flowers with `isDemo = false`, and set `DEMO_MODE=false`.

---

## Tests

```bash
cd backend && npm test        # needs the test DB (npm run db:local running); applies migrations automatically
cd frontend && npm test
npm run typecheck             # in either folder
```

Backend: **89 tests**. They use a real PostgreSQL test database and a pinned business clock.

| Area | Covered |
|---|---|
| Intent and business identification (`tests/unit`) | Intent and business routing, entity extraction (relative/absolute dates, times), the confirmation-phrase guard, tool registry and schemas |
| Clinic (`tests/integration/clinic.test.ts`) | Schedules, time off, past-time filtering, booking, concurrent double-booking, patient overlap, idempotency (service and REST), reschedule, cancel, phone-verified tracking, Zod 400s |
| Florist (`tests/integration/florist.test.ts`) | Catalogue, pricing, free delivery, unknown flower, insufficient stock, atomic rollback, concurrent overselling, same-day cut-off, idempotency, cancel restores stock exactly once, REST 409 |
| Agent (`tests/integration/agent.test.ts`) | Scripted model: tool loop, parallel calls, invalid args / unknown tool, step limit, context across turns, confirmation enforcement (same turn, non-explicit reply, valid "yes"), hallucinated reference guard, unavailable-slot errors, button confirm (concurrent double-click), discard, expiry, OpenAI API failure → 502, Responses API request shape, PostgreSQL down → 503, tool-level DB failure → safe error |
| End-to-end conversations (`tests/integration/mock-conversation.test.ts`) | Multi-turn clinic booking with follow-up questions, unavailable time, decline, track and cancel, florist order with totals, insufficient stock, all through the HTTP API |

Frontend: **3 tests**: summary → Confirm → confirmation card, AI error → Retry, and Cancel.

---

## Known limitations

- There is no user authentication. A conversation id works like a bearer token: whoever holds it can read that chat. The UI keeps history in browser `localStorage` only. Add auth before exposing this publicly.
- The mock AI is deliberately simple (keywords and regexes). Use OpenAI mode for free-form language.
- Payments are out of scope: clinic fees are paid at the clinic, and florist totals are calculated but not charged.
