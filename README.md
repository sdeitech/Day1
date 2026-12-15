# AgentHub — Clinic & Florist AI Agents

A full-stack web application with two independent conversational AI agents that perform **real operations**
against a PostgreSQL database through LLM tool calling:

| Agent | What it does |
|---|---|
| **Clara — Clinic AI Assistant** | Finds doctors by specialty, checks real free slots, books / reschedules / cancels appointments, looks up appointment details. Never diagnoses; directs emergencies to emergency services. |
| **Flora — Florist AI Assistant** | Recommends flowers by occasion and budget, shows products with images and prices, prices the cart (incl. delivery), places delivery orders, tracks and cancels orders under business rules. |

Both agents share one orchestration layer (prompts → OpenAI tool calling → tool execution → memory), but each has its own
system prompt, tools, entities, services and conversation history. The model only learns facts from tool results, and
confirmation cards in the UI are rendered from **backend results**, never from model text.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the design, data model and domain rules.

---

## Tech stack

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS v4, React Router, Axios, lucide-react, Vitest + Testing Library
- **Backend:** Java 21, Spring Boot 3.5, Spring Security (JWT, BCrypt, RBAC), Spring Data JPA / Hibernate, Flyway, Bean Validation
- **Database:** PostgreSQL 16
- **AI:** OpenAI Chat Completions API with function/tool calling (any OpenAI-compatible endpoint)
- **Tests:** JUnit 5, Spring Boot Test + MockMvc, Testcontainers (real PostgreSQL), Mockito
- **Ops:** Docker multi-stage images, docker-compose, nginx

## Project structure

```
.
├── backend/                         Spring Boot API
│   ├── src/main/java/com/aiagent/
│   │   ├── config/                  security, properties, seed data, web config
│   │   ├── controller/              auth, profile, admin users, agents (chat), conversations
│   │   ├── service/                 auth, users, conversations, reference codes
│   │   ├── repository/  entity/  dto/
│   │   ├── security/                JWT service + filter, principal, JSON 401/403
│   │   ├── exception/               typed API errors + global handler
│   │   ├── ai/
│   │   │   ├── agent/               AgentDefinition SPI, registry, AgentOrchestrator (tool loop)
│   │   │   ├── tools/               AgentTool SPI, ToolResult/UiBlock, argument binding/validation
│   │   │   ├── prompts/             PromptLoader (templates in resources/prompts/*.md)
│   │   │   └── llm/                 LlmClient + OpenAiChatClient
│   │   ├── clinic/                  entity, repository, dto, service, controller, agent (ClinicAgent + ClinicTools)
│   │   └── florist/                 entity, repository, dto, service, controller, agent (FloristAgent + FloristTools)
│   ├── src/main/resources/
│   │   ├── db/migration/V1__init_schema.sql
│   │   └── prompts/clinic-system.md, florist-system.md
│   └── src/test/java/...            unit + integration tests
├── frontend/                        React app
│   └── src/{components,pages,layouts,services,hooks,contexts,routes,utils,types,test}
├── docs/ARCHITECTURE.md
├── docker-compose.yml
└── .env.example
```

---

## Quick start (Docker)

Requirements: Docker with Compose v2.

```bash
cp .env.example .env
# edit .env: set JWT_SECRET (e.g. `openssl rand -base64 48`) and OPENAI_API_KEY
docker compose up -d --build
```

Open **http://localhost:3000** and sign in with a demo account (below).

| Service | URL |
|---|---|
| Web app | http://localhost:3000 |
| Backend API | http://localhost:8081/api |
| PostgreSQL | localhost:5433 (user/password `aiagent`) |

Host ports can be changed in `.env` (`FRONTEND_HOST_PORT`, `BACKEND_HOST_PORT`, `DB_HOST_PORT`).

### Demo accounts (seeded on first start)

| Role | Email | Password |
|---|---|---|
| Admin (+ staff) | `admin@aiagent.local` | `Admin@12345` |
| Staff | `staff@aiagent.local` | `Staff@12345` |
| Customer | `customer@aiagent.local` | `Customer@12345` |

Seed data also includes 8 doctors (7 specialties) with weekly schedules, and 6 flower categories with 16 products,
stock levels and occasion tags. **Change or remove the demo accounts before any real deployment** (`SEED_DATA=false`
disables seeding; it only ever seeds empty tables).

---

## Local development

Requirements: Java 21, Node 20+ (22 recommended), Docker (for PostgreSQL and the backend integration tests).

```bash
# 1. Database
docker compose up -d postgres            # PostgreSQL on localhost:5433

# 2. Backend (http://localhost:8081)
cd backend
export JWT_SECRET="$(openssl rand -base64 48)"
export OPENAI_API_KEY=sk-...              # optional, see below
./mvnw spring-boot:run

# 3. Frontend (http://localhost:5173, proxies /api and /uploads to :8081)
cd frontend
npm install
npm run dev
```

Environment templates: [`backend/.env.example`](backend/.env.example), [`frontend/.env.example`](frontend/.env.example),
[`.env.example`](.env.example) (Docker). Spring Boot reads environment variables; export them in your shell or use your
IDE's run configuration.

## Configuring the AI (OpenAI)

| Variable | Default | Notes |
|---|---|---|
| `OPENAI_API_KEY` | _(empty)_ | Required for the agents to answer. Server-side only — never sent to the browser. |
| `OPENAI_MODEL` | `gpt-4o-mini` | Any Chat Completions model with tool calling. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Point at Azure/OpenAI-compatible gateways if needed, e.g. OpenRouter: `https://openrouter.ai/api/v1`. |
| `OPENAI_FREE_MODELS_ONLY` | `false` | When `true`, the server refuses to send any request unless `OPENAI_MODEL` ends in `:free` (OpenRouter's zero-cost variants), so a paid model can never be billed. |
| `OPENAI_TEMPERATURE` | `0.3` | Leave empty for models that don't accept a temperature. |
| `AI_MAX_TOOL_ITERATIONS` | `8` | Max LLM↔tool round-trips per user message. |
| `AI_HISTORY_WINDOW` | `40` | Messages (incl. tool messages) replayed as context each turn. |
| `APP_TIMEZONE` | `UTC` | Business timezone for "today", slots and delivery dates. |

Without a key the app works fully (management pages, REST APIs), the UI shows a "not configured" banner, and
`POST /api/agents/{agent}/chat` returns `503 AI_UNAVAILABLE`. There are no canned/fake AI replies.

## Other configuration

| Variable | Default | Purpose |
|---|---|---|
| `JWT_SECRET` | — (required) | HMAC signing key, ≥ 32 bytes. Startup fails if missing/short. |
| `JWT_EXPIRATION_MINUTES` | `1440` | Token lifetime. |
| `DB_URL` / `DB_USERNAME` / `DB_PASSWORD` | `jdbc:postgresql://localhost:5433/aiagent` / `aiagent` / `aiagent` | Database. |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173,http://localhost:3000` | Comma-separated. |
| `SEED_DATA` | `true` | Seed demo data into empty tables. |
| `UPLOADS_DIR` | `uploads` | Where uploaded product images are stored (served at `/uploads/**`). |
| `CLINIC_NAME`, `SHOP_NAME` | CityCare Clinic, Bloom & Petal Florist | Used in prompts and UI. |
| `FLORIST_DELIVERY_FEE`, `FLORIST_FREE_DELIVERY_THRESHOLD`, `FLORIST_CURRENCY` | 7.99, 75.00, USD | Pricing rules. |

---

## How the agents work

```
User message ─► AgentOrchestrator
                  ├─ load conversation (owner + agent type checked), persist user message
                  ├─ system prompt (persona, rules, today's date, signed-in user) + recent history
                  └─ loop (≤ AI_MAX_TOOL_ITERATIONS):
                       LLM ─► tool calls? ──yes──► execute each tool via services (authorization via ToolContext)
                                │                    ├─ success → {"success":true,"data":…} + UI blocks
                                │                    └─ failure → {"success":false,"error":…}  (model must recover)
                                └─no──► final reply persisted with UI blocks (cards) ─► frontend
```

- **No invented data:** availability, prices, stock, totals, delivery dates and IDs come only from tools. Booking only
  succeeds for a slot the slot engine reports as free; orders are priced from the database and stock is row-locked.
- **No false confirmations:** booking/order confirmation cards are produced from successful tool results. If the LLM
  fails *after* a booking succeeded, the real confirmation card is still returned.
- **Separation:** each agent exposes only its own tools; a conversation is bound to one agent and cannot be continued
  through the other; conversations are private to their owner.
- **Memory:** full history (incl. tool calls/results) is stored in `messages`; each turn replays a window of it,
  trimmed to start at a user message with tool-call/result pairs intact.

### Clinic tools
`listSpecializations`, `searchDoctors(specialization)`, `getDoctorDetails(doctorId)`, `checkAvailableSlots(doctorId, date)`,
`findNextAvailableSlots(doctorId, fromDate?)`, `bookAppointment(patientDetails, doctorId, date, time, reason?)`,
`rescheduleAppointment(appointmentId, newDate, newTime)`, `cancelAppointment(appointmentId)`,
`getAppointmentDetails(appointmentId)`, `listMyAppointments`

### Florist tools
`listCategories`, `searchFlowers(category?, query?, occasion?, maxPrice?)`, `getFlowerDetails(productId)`,
`recommendFlowers(occasion, budget?)`, `checkProductAvailability(productId, quantity?)`, `calculateOrderTotal(cart)`,
`getDeliveryOptions`, `createFlowerOrder(customerDetails, cart, deliveryDetails)`, `trackFlowerOrder(orderId)`,
`cancelFlowerOrder(orderId)`, `listMyOrders`

### Example conversations
- *"I'd like to see a cardiologist next week"* → doctor cards → *"When is Dr. Chen next available?"* → slot picker →
  click a time → Clara confirms details → booking card with `APT-XXXXXXXX`.
- *"Birthday flowers under $60"* → product cards → *Add to order* → price summary → recipient/address/date →
  order card with `FLW-XXXXXXXX`. *"Track my order"* / *"Cancel FLW-…"*.

## Intake Agent — voice/text → structured record + SOAP note

Staff-only page **Intake Agent** (`/intake`). You type, paste, record or upload audio for a **clinical consultation**
or a **shipment booking**. The agent pulls out every key in the schema, gives each one a status and drafts a note:

| Status | Meaning | How it is decided |
|---|---|---|
| `EXTRACTED` | Stated in the input | The model must quote the input verbatim; the server checks the quote really occurs in the input, and for numbers / phone / PIN codes that the quote contains the value itself. Otherwise it is downgraded to `INFERRED`. |
| `INFERRED` | Derived from the input, needs a check | Relative dates ("review in 2 weeks"), unit conversions (tonnes → kg), expanded abbreviations (BD → twice daily), sex from pronouns, spoken digits… The note says why. |
| `MISSING` | Not in the input | Blank, "unknown", contradictory or unreadable values. Required keys still missing are listed (including sub-keys such as `medications[3].dose`). |

- **Schemas** (`extraction/schema/ExtractionSchemas.java`):
  *Clinical* `patient_name*, patient_id*, age*, sex*, chief_complaint*, duration*, vitals.bp_systolic, vitals.bp_diastolic,
  history[], medications[] {name*, dose*, frequency*, action: start|continue|stop}, investigations[], diagnosis, follow_up_date`.
  *Logistics* `customer_name*, company*, contact_phone*, contact_email, origin_city*, origin_pincode*, destination_city*,
  destination_pincode*, commodity*, package_type, package_count*, weight_kg*, dimensions, hazardous*, pickup_date*,
  vehicle_type, insurance_required`.
- **Notes are built from fields, not by the LLM**: the clinical schema produces a **SOAP note** (Patient / S / O / A / P),
  the logistics schema a **shipment summary**. Inferred lines are marked, missing ones say "Not documented", so the note
  never contains anything that is not in the structured record. Copy or download as text.
- **Status is maintained per record**: add more input (e.g. dictate the missing items or a correction) and the agent
  re-reads all inputs; the response lists every key whose status or value changed. Records are private to their creator.
- **Voice**: *Record* / *Audio file* send audio to `POST /api/extractions/transcribe` (OpenAI-compatible
  `/audio/transcriptions`, default `whisper-1`, with a domain vocabulary hint). The transcript lands in the editable text
  box for correction before extraction. If server transcription is not available, the page falls back to the
  browser's own dictation (Web Speech API, Chrome/Edge/Safari).
- **Warnings** (never change a status): out-of-range age/BP/weight, systolic ≤ diastolic, PIN code ≠ 6 digits, invalid
  email, dates in the past.

| Variable | Default | Notes |
|---|---|---|
| `TRANSCRIPTION_API_KEY` | _(OPENAI_API_KEY)_ | Key for speech-to-text. |
| `TRANSCRIPTION_BASE_URL` | _(OPENAI_BASE_URL)_ | E.g. `https://api.openai.com/v1` or Groq `https://api.groq.com/openai/v1`. OpenRouter has no transcription endpoint. |
| `TRANSCRIPTION_MODEL` | `whisper-1` | Groq: `whisper-large-v3`. |
| `EXTRACTION_MAX_INPUT_CHARS` / `EXTRACTION_MAX_TRANSCRIPT_CHARS` | 20000 / 60000 | Per input / per record. |

With `OPENAI_FREE_MODELS_ONLY=true` server transcription is disabled (speech-to-text models are paid) and the browser's dictation is used.

API (STAFF/ADMIN): `GET /api/extractions/config`, `GET /api/extractions?schema=`, `POST /api/extractions {schemaId, text, mode: TEXT|VOICE}`,
`GET /api/extractions/{id}`, `POST /api/extractions/{id}/inputs {text, mode}`, `DELETE /api/extractions/{id}`,
`POST /api/extractions/transcribe` (multipart `file`, optional `schemaId`, `language`).

## Business rules

**Clinic:** weekly availability windows per doctor (ISO day, start, end, slot length); slots = windows − active
appointments − past times; bookable from today up to 60 days ahead; double booking prevented by a partial unique index
`(doctor_id, appointment_date, start_time) WHERE status <> 'CANCELLED'` (tested with concurrent requests); only future
`BOOKED`/`RESCHEDULED` appointments can be changed; doctors with history are deactivated instead of deleted.

**Florist:** delivery from tomorrow up to 30 days ahead in `MORNING` 9–12 / `AFTERNOON` 12–16 / `EVENING` 16–20;
delivery fee 7.99, free from a 75.00 subtotal; new orders are `PENDING` → `CONFIRMED` → `OUT_FOR_DELIVERY` →
`DELIVERED`; customers may cancel `PENDING`/`CONFIRMED` orders until 24h before the delivery day (staff any time before
dispatch); cancelling restocks inventory; products with order history are deactivated instead of deleted.

## Roles

| Role | Can |
|---|---|
| `CUSTOMER` | Chat with both agents; see/cancel/reschedule own appointments; see/cancel own orders; browse doctors and catalogue. |
| `STAFF` | Everything above for **all** customers, plus manage doctors/schedules, products/categories/stock/images, order status, appointment completion. |
| `ADMIN` | Staff rights plus user management (roles, enable/disable). |

---

## REST API (summary)

All endpoints except register/login/health require `Authorization: Bearer <token>`. Errors use a consistent body:
`{ timestamp, status, code, message, path, fieldErrors? }`.

| Method & path | Description |
|---|---|
| `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` | Authentication |
| `GET/PUT /api/profile`, `POST /api/profile/password` | Own profile |
| `GET /api/admin/users`, `PUT /api/admin/users/{id}` | Admin user management |
| `GET /api/agents` | Agents, suggestions, tool names, AI configured flag |
| `POST /api/agents/{clinic\|florist}/chat` | `{ message, conversationId? }` → `{ conversationId, title, reply{content, uiBlocks} }` |
| `GET /api/conversations?agent=`, `GET/PATCH/DELETE /api/conversations/{id}` | Conversation history |
| `GET /api/clinic/doctors?specialization=&q=&activeOnly=`, `GET /api/clinic/doctors/specializations` | Doctors |
| `GET /api/clinic/doctors/{id}`, `GET /api/clinic/doctors/{id}/slots?date=` | Doctor details, free slots |
| `POST/PUT/DELETE /api/clinic/doctors[/{id}]`, `PUT /api/clinic/doctors/{id}/availability` | Staff: manage doctors |
| `GET/POST /api/clinic/appointments`, `GET /api/clinic/appointments/{code}` | List (own/all), book, details |
| `PUT /api/clinic/appointments/{code}/reschedule`, `POST …/{code}/cancel`, `PATCH …/{code}/status` | Change appointments |
| `GET /api/florist/categories`, `POST/PUT/DELETE …` | Categories |
| `GET /api/florist/products?category=&q=&occasion=&maxPrice=`, `GET …/recommendations?occasion=&budget=` | Catalogue |
| `POST/PUT/DELETE /api/florist/products[/{id}]`, `PUT …/{id}/stock`, `POST …/{id}/image` (multipart) | Staff: products |
| `POST /api/florist/orders/quote`, `POST /api/florist/orders`, `GET /api/florist/orders` | Quote, create, list |
| `GET /api/florist/orders/{code}`, `POST …/{code}/cancel`, `PATCH …/{code}/status` | Track, cancel, staff status |
| `GET /api/clinic/appointments/stats`, `GET /api/florist/orders/stats` | Staff dashboard stats |

## Security

- BCrypt (cost 12) password hashing; stateless JWT (HS384) with issuer and expiry; startup refuses weak secrets.
- Role-based access with `@PreAuthorize` and URL rules; customers only reach their own appointments, orders and
  conversations (others are reported as *not found* to avoid leaking existence). The same checks apply inside AI tools.
- Bean Validation on every request DTO; AI tool arguments are bound to the **same** validated DTOs.
- JPA/parameterized queries only; no string-built SQL.
- Uploads: JPEG/PNG/WebP only, ≤ 5 MB, content checked by magic bytes, random file names.
- The OpenAI key lives only in backend environment variables; provider errors are mapped to safe messages.
- Model output is rendered with a minimal Markdown renderer that never injects HTML.

## Testing

```bash
cd backend && ./mvnw test        # 41 tests: unit + integration (Testcontainers starts PostgreSQL; Docker required)
cd frontend && npm test          # Vitest component/unit tests
cd frontend && npm run typecheck && npm run lint && npm run build
```

Backend tests cover auth/RBAC, slot generation, the full appointment lifecycle, **concurrent double-booking**
(8 threads, 1 winner), florist pricing/inventory/cancellation rules, image upload validation, the OpenAI HTTP client
(against a local fake server), and the agent orchestrator end-to-end with a scripted LLM: real tool execution,
context replay, tool-error recovery, agent isolation and provider-failure handling.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Backend exits with `JWT_SECRET must be set…` | Set `JWT_SECRET` to ≥ 32 characters. |
| Chat shows "AI service is not configured" / 503 | Set `OPENAI_API_KEY` for the backend and restart it. |
| `The configured AI model … is not available` | Set `OPENAI_MODEL` to a model your key can use. |
| `The configured AI model is not a free model…` | `OPENAI_FREE_MODELS_ONLY=true` and the model has no `:free` suffix. Use a free model ID, e.g. `meta/muse-ember-1.1:free`. |
| Port already in use | Change `*_HOST_PORT` in `.env` (or `SERVER_PORT` for local backend). |
| Backend tests fail to start | Testcontainers needs a running Docker daemon. |
| Dates/slots look off by a day | Set `APP_TIMEZONE` to your business timezone. |

## Not included (next steps for production)

Payment processing (orders are `PENDING` until the shop confirms; no card data is ever collected in chat),
email/SMS notifications, refresh tokens, rate limiting, doctor leave/holiday calendars, and streaming responses.
