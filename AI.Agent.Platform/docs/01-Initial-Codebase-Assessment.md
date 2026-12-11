# 01 – Initial Codebase Assessment

Assessment of the `AI.Agent.Platform` starter, performed **before** any changes (2026-12-11).

## 1. What was delivered

| Area | Starter content |
|---|---|
| Solution | 7 projects (`Agent.API`, `Agent.Application`, `Agent.Domain`, `Agent.Infrastructure`, `Agent.Clinic`, `Agent.Flourish`, `Agent.Shared`), all `net10.0` |
| Domain | 4 records (`ChatRequest`, `ChatReply`, `BookingDraft`, `BookingResult`) |
| Application | 2 interfaces: `IBookingGateway` (search/prepare/commit) and `IAgentModel` |
| Infrastructure | `OpenAiModel` – raw HTTP call to the OpenAI *Responses* API with a single `search` tool, 4-iteration loop |
| Clinic / Flourish | Two **identical** `MockGateway` classes (2 hard-coded items each), plus one-line prompt files that were never loaded |
| API | Minimal-API `Program.cs`: `/health`, `/api/{domain}/search|chat|prepare|confirm`, in-memory `ConcurrentDictionary` of drafts |
| Shared | One constant (`DemoWarning`) – unused |
| Frontend | Angular 20, one inline component in `main.ts` (domain select, chat box, search/select/confirm) |
| Docker | `Dockerfile` (sdk/aspnet 10), `docker-compose.yml` (Postgres 17, Redis 7, API) – DB and Redis **not connected** to the code |
| Tests | `tests/README.md` (manual plan) and `smoke.http`; **no automated tests** |

## 2. Build results

| Build | Result |
|---|---|
| `dotnet build` | **Failed** – 7 × `NETSDK1045`: the machine has .NET SDK 9.0.302 only; projects target `net10.0`. No code-level errors could be observed until retargeted. |
| `npm install && ng build` | **Succeeded** (Angular 20.3, 189 kB initial bundle). `npm install` took ~8 minutes on this network. |
| Docker | Docker 28.1 available; host port 5432 is blocked on this workstation (Windows reserved range / conflict). |

## 3. Classification

### Working functionality
- Health endpoint.
- Mock search / prepare / confirm flow with a 5-minute in-memory draft token, explicit `confirmed=true` check, cross-domain token check, single-booking-per-item lock and idempotent re-confirmation (same token → same result).
- Optional OpenAI function calling limited to a read-only search tool (when a key is present).
- CORS restricted to `localhost:4200`; ports bound to `127.0.0.1` in compose.

### Partially implemented
- **LLM integration**: OpenAI-only, Responses API, non-streaming, no usage tracking, no retries/timeouts policy, `EnsureSuccessStatusCode` leaks failures as 500s.
- **Confirmation**: present but token is the only control (no identity, no expiry persistence, lost on restart).
- **Agents**: two folders exist, but behaviour is duplicated and generic; prompts are not wired in.
- **Docker**: Postgres/Redis provisioned but unused.

### Missing functionality (against the master prompt)
Agent/tool/registry abstractions; workflow engine; multi-turn memory; persistence (EF Core, migrations); Redis sessions; authentication/authorization; tenant isolation; identity verification; all clinic tools except search; all Flourish commerce features (catalogue, cart, pricing, delivery, payment, order status/cancel); reschedule/cancel; human handover; emergency escalation; notifications; knowledge base/RAG; admin portal; usage/cost analytics; audit logs; rate limiting; security headers; secret management; logging/telemetry; voice; automated tests.

### Architectural issues
- Clean Architecture only nominal: Domain contains API DTOs; Application has no use cases; `IAgentModel` takes a gateway (LLM layer coupled to business gateway).
- `Program.cs` holds business logic (draft store, confirmation rules) and service location (`app.Services.GetServices<...>().Single(...)`).
- Domain routing by string `{domain}` with `.Single()` → unhandled 500 for unknown domains.
- `HttpClient` created manually (`new HttpClient`) – no `IHttpClientFactory`, no resilience.
- Two copy-pasted mock gateways – violates DRY and the "one reusable platform" requirement.
- Mocks are hard-wired; no switch between mock and real integrations and no production guard.

### Security risks
- No authentication or authorization on any endpoint (anyone on the host can book/confirm).
- No tenant model; no ownership checks.
- Confirmation tokens are bearer secrets kept in memory; no binding to user/session.
- No rate limiting (LLM cost abuse), no input size limits, no security headers, `AllowedHosts` only.
- API key read from plain configuration/environment; no Key Vault/User Secrets guidance enforced.
- Errors from the LLM call surface as unhandled exceptions.

### Technical debt
- Single-line, unformatted C# files; no XML docs; magic strings (`"clinic"`, `"flourish"`, `"slot-1"`); unused `Agent.Shared`; unused prompt files; no logging; no tests; README states compilation never verified.

### External dependencies / unknowns
- **Clinic system API** – not documented (no endpoints, auth, availability semantics).
- **Flourish business model and API** – not provided (catalogue, pricing, tax, delivery, payment provider).
- LLM provider and keys (user requested free tiers initially).
- Identity provider for production OAuth 2.0 / OIDC.
- Notification channels (email/SMS) and telephony provider for voice.
- Healthcare compliance decisions (HIPAA scope, BAAs, approved vendors).

## 4. Recommended implementation sequence (followed)
1. Make the solution build (framework fallback), restructure into real Clean Architecture layers.
2. Core engine: agent/tool/LLM abstractions, controlled tool loop, workflow state machine, confirmation and transaction services.
3. Persistence (PostgreSQL + EF migrations), Redis session state, tenant isolation.
4. Clinic agent (mock clinic system) and Flourish agent (mock commerce system) as modules on the shared engine.
5. API: JWT/OIDC auth, RBAC, rate limits, security headers, ProblemDetails, SignalR streaming, admin endpoints.
6. Angular customer chat + admin portal.
7. Knowledge base (RAG) on the same engine as a platform tool.
8. Automated tests, documentation, gap analysis.
9. Later phases: real API adapters (after contracts), voice channel, Azure deployment, compliance review.
