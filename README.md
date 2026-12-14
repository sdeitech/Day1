# Booking Agent — multi-domain AI booking & ordering assistant

Angular chat UI → **ASP.NET Core API** (security, validation, transactions) ⇄ **LangGraph agent** (TypeScript) → Claude or OpenAI.
The LLM only *understands and orchestrates*. Everything that must be correct (availability, prices, permissions, writes) is deterministic backend code.

```
BookingAgent/
├── frontend/booking-agent-angular     Angular 19 chat UI, appointments & orders pages
├── backend/                           .NET 9 Clean Architecture
│   ├── BookingAgent.Domain            entities, enums
│   ├── BookingAgent.Application       services, validation rules, pricing, confirm-then-execute, DTOs
│   ├── BookingAgent.Infrastructure    EF Core (SQL Server), migrations, JWT, payment gateway stub, agent HTTP client
│   ├── BookingAgent.API               controllers, auth, rate limiting, Serilog, OpenTelemetry, SignalR, Swagger
│   └── BookingAgent.Tests             unit + integration (real EF Core/SQLite, real HTTP pipeline)
├── ai-agent/booking-agent-langgraph   LangGraph graph, nodes, tools, prompts, validators, domain plug-ins, tests
├── docs/                              api-contract.md, agent-design.md, example-conversations.md
└── docker-compose.yml  (SQL Server, Redis, API, agent, web)
```

## How a booking stays safe
1. **Intent + slots**: the agent classifies intent (structured output, zod) and extracts entities. Relative dates ("tomorrow") are resolved by code in the user's time zone.
2. **Validation is not the LLM's job**: business hours, doctor schedules/slots, table capacity, stock, delivery coverage, min order, duplicates, past dates are enforced by the backend (`AppointmentService.ValidateAsync`, `ReservationService.ValidateAsync`, `PricingService`). Availability and prices come only from database-backed tools.
3. **Confirm-then-execute** (`ActionService`): the agent can only *prepare* an action (stored server-side with a payload hash and expiry). Only the **authenticated human** can confirm it (Confirm button, or a bare "yes" that the **API gateway** — not the LLM — matches against a pending action in the same session and user). `execute` refuses anything not confirmed, re-validates everything, runs in one DB transaction, and is idempotent.
4. **No double booking even under races**: unique filtered index on `(DoctorId, StartUtc)` for active appointments; 30-minute `TableSlotLock` rows with a unique `(TableId, SlotStartUtc)`; stock decremented with a conditional atomic `UPDATE … WHERE Stock >= qty`; payment compensation (refund) if the transaction fails after authorisation; `Idempotency-Key` on REST writes.
5. **Least privilege**: tools run with the *end user's* forwarded JWT, so ownership checks apply exactly as for a direct API call. Other users' resources return 404. The agent never receives tokens in state/checkpoints and the LLM never sees tokens or contact details.
6. **Never claims success unless the backend did**: the reference number shown to the user is the one returned by `/api/tools/execute`.

Medical safety: no diagnosis, advice or triage; emergency phrases short-circuit to configured guidance before any LLM call; chat history is stored with e-mail/phone redacted.

## Run locally (no Docker)
Prereqs: .NET 9 SDK, Node 20+, SQL Server (or LocalDB/Docker `mcr.microsoft.com/mssql/server`), optional Redis, an Anthropic or OpenAI key.

```powershell
# 1. Backend (http://localhost:5080, Swagger at /swagger). Development settings seed demo data + auto-migrate.
cd backend
dotnet user-secrets --project BookingAgent.API set "ConnectionStrings:Default" "Server=localhost,1433;Database=BookingAgent;User Id=sa;Password=<your pw>;TrustServerCertificate=True"
dotnet run --project BookingAgent.API --launch-profile http

# 2. Agent (http://localhost:4000)
cd ai-agent/booking-agent-langgraph
copy .env.example .env      # set LLM_PROVIDER, key, AGENT_API_KEY=dev-agent-key, BACKEND_URL=http://localhost:5080
npm install
npm run dev

# 3. Frontend (http://localhost:4200, proxies /api and /hubs to :5080)
cd frontend/booking-agent-angular
npm install
npm start
```
Demo logins (Development seed only): `demo@bookingagent.local` / `Demo#Passw0rd1` (also `other@…` and `staff@…`).
To try the SQLite provider without SQL Server: set `Database__Provider=Sqlite` and `ConnectionStrings__Default="Data Source=bookingagent.db"`.

## Docker
```powershell
copy .env.example .env      # fill in secrets (see comments); SEED_ENABLED=true + SEED_DEMO_PASSWORD for a demo
docker compose up --build   # web http://localhost:8081
```
The compose file is **not verified in this repo's CI environment** (Docker was unavailable while it was written); validate it with `docker compose config` first.

## Configuration (env vars, `__` = nesting)
| Setting | Purpose |
|---|---|
| `ConnectionStrings__Default` / `__Redis` | SQL Server / Redis (Redis optional: distributed cache + agent checkpoints) |
| `Jwt__SigningKey` (≥32 chars, required), `Jwt__Issuer/Audience/ExpiryMinutes` | token validation — the API refuses to start without a key |
| `Agent__BaseUrl`, `Agent__ApiKey`, `Agent__TimeoutSeconds` | API → agent service-to-service auth |
| `Cors__Origins__0` | allowed browser origin |
| `Business__*` | currency, lead time, cancellation cutoff, pending-action TTL, emergency guidance text |
| `RateLimits__*` | per-minute limits (global / auth / chat) |
| `OpenTelemetry__OtlpEndpoint` | export traces/metrics |
| `Seed__Enabled`, `Seed__DemoPassword` | demo data (off by default) |
| Agent: `LLM_PROVIDER=anthropic\|openai`, `LLM_MODEL`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `REDIS_URL`, `AGENT_API_KEY`, `BACKEND_URL` | see `ai-agent/.../.env.example` |

Secrets must come from environment / a secret store (user-secrets, Key Vault, Docker secrets), never from committed files.

## API (Swagger: `/swagger` when enabled)
`POST /api/agent/chat` · `GET/POST /api/appointments`, `PUT/DELETE /api/appointments/{id}` · `GET/POST /api/orders`, `GET /api/orders/{id}`, `POST /api/orders/quote` · `POST /api/availability/search` · plus auth, reservations, catalog, tool endpoints and a SignalR hub. Full contract: [docs/api-contract.md](docs/api-contract.md).

## Tests
```powershell
cd backend; dotnet test                                   # 50 tests: rules, concurrency, security, HTTP pipeline
cd ai-agent/booking-agent-langgraph; npm test             # 143 tests: graph/domain scenarios with a fake LLM and fake backend
cd frontend/booking-agent-angular; npm test               # unit tests
```
Coverage of the requested scenarios: complete/incomplete clinic booking, invalid date, unavailable doctor, duplicate appointment, restaurant reservation, multi-item food order, out-of-stock product, order cancellation, rescheduling, intent switch, unauthorized access, prompt injection, LLM outage, tool timeout, concurrent bookings — backend scenarios are in `backend/BookingAgent.Tests`, conversational ones in the agent's `tests/`.

## Adding a new business domain
Backend: add entities + a service with `Validate…`, `…Core` methods, a `PendingActionKind` and a `Prepare…` method in `ActionService`, then a tool endpoint. Agent: add a `DomainModule` in `src/domains/` and register it in `domains/registry.ts` — the graph itself does not change. See [docs/agent-design.md](docs/agent-design.md).

## Known limitations / before real production
- **Payments** use `SimulatedPaymentGateway`. Implement `IPaymentGateway` with a real PSP (Stripe, Adyen…) and use its tokenised card flow; never handle raw card data.
- **Notifications** are SignalR pushes + logs; add e-mail/SMS by implementing `INotificationService`.
- The agent replies per request (no token streaming from the LLM); the UI reveals text progressively client-side.
- Auth is local JWT (HS256). For OAuth 2.0/OIDC point `JwtBearer` at your IdP (`Authority`/`Audience`) and drop `/api/auth/*`.
- `OpenTelemetry.Exporter.OpenTelemetryProtocol 1.12.0` carries a moderate advisory (GHSA-4625-4j76-fww9) whose fix needs .NET 10-era packages; upgrade when moving to .NET 10 or leave OTLP export disabled.
- Healthcare use needs a compliance review (HIPAA/GDPR: DPA with the LLM vendor, retention, audit access, consent). Only minimal PII (name, phone) is stored for appointments; no clinical data.
- Order status progression is staff-driven (`PUT /api/orders/{id}/status`); integrate your kitchen/courier system for automatic updates.

## Agent limitations (from the build)
- Table reservations can't be cancelled or modified via the agent yet (no backend prepare endpoint); the agent routes these to human support. Placed orders can't be edited: it offers cancel + re-order.
- The Redis checkpointer path is wired with a safe fallback to in-memory but was not run against a live Redis; Docker images were not built.
- Vitest is pinned to 3.2 for Node 20.15; Node 20.19+ is recommended.
