# AI Agent Platform

A reusable, action-oriented AI agent platform (ASP.NET Core + Angular) with two agents on one engine:

* **Clinic Appointment Assistant** – verify patients, search providers, real-time slots, book / reschedule / cancel, emergency escalation, human handover.
* **Flourish Order Assistant** – catalogue, stock, cart, authoritative pricing, delivery, order summary, hosted payment + signed webhook, order status / cancel.

> ⚠️ **DEMO MODE.** Both business systems are **mock integrations with synthetic data** (no real API contracts have been
> provided yet – see `docs/04-API-Gap-Analysis.md`). Nothing real is booked, ordered or charged; every transaction is labelled DEMO.
> Do not enter real patient or customer data.

## Documentation
| Doc | Content |
|---|---|
| `docs/01-Initial-Codebase-Assessment.md` | State of the starter before changes |
| `docs/02-Architecture.md` | Layers, turn pipeline, transaction safety, how to add an agent |
| `docs/03-API-Contract.md` | REST + SignalR contract used by the frontend |
| `docs/04-API-Gap-Analysis.md` | What is needed from the clinic and Flourish systems |
| `docs/05-Security-and-Compliance.md` | Controls, gaps, HIPAA notes |
| `docs/06-Voice-Agent-Plan.md` | Voice phase design |

## Prerequisites
* .NET SDK **10** (recommended; the projects target `net10.0`). With only the .NET 9 SDK installed the build automatically falls back to `net9.0` (see `Directory.Build.props`).
* Node 20+/22 and npm, Docker Desktop (for PostgreSQL + Redis).

## Free LLM keys (initial setup)
The platform talks to any OpenAI-compatible endpoint. Free options pre-configured in `src/Agent.API/appsettings.json`:

| Provider | Get a free key | Default model |
|---|---|---|
| **Google Gemini** (default) | https://aistudio.google.com/apikey | `gemini-3.5-flash` (+ `gemini-embedding-001` for the knowledge base) |
| **Groq** (fallback 1) | https://console.groq.com/keys | `llama-3.3-70b-versatile` |
| **OpenRouter** (fallback 2) | https://openrouter.ai/keys | `meta-llama/llama-3.3-70b-instruct:free` |
| **Ollama** (local, no key) | https://ollama.com – `ollama pull qwen2.5:7b` | set `Llm:Providers:Ollama:Enabled=true` |

Store keys with **User Secrets** (never in appsettings or git):
```powershell
cd src/Agent.API
dotnet user-secrets set "Llm:Providers:Gemini:ApiKey" "YOUR_GEMINI_KEY"
dotnet user-secrets set "Llm:Providers:Groq:ApiKey" "YOUR_GROQ_KEY"
```
**Gemini free-tier limits:** about 5 requests/minute per model, and one chat turn can use 2–4 requests. On HTTP 429 the platform automatically retries with the fallback models in `Llm:Providers:Gemini:FallbackModels` (`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`), which have separate quotas, so busy turns get slower (up to about a minute) rather than failing. For smooth demos add a Groq key too, or use a paid tier.

One key is enough; configured fallbacks are used automatically on rate limits (429) or outages. Free tiers have rate limits
and their terms may allow providers to use inputs – **synthetic data only** (see the compliance doc). Switch to OpenAI or
Azure OpenAI later by setting `Llm:DefaultProvider` (or per agent in the admin portal) and adding the key.

## Run locally
```powershell
docker compose up -d postgres redis          # Postgres on 127.0.0.1:55432, Redis on 127.0.0.1:56379
dotnet run --project src/Agent.API            # http://localhost:5080 – migrates + seeds on start (Development)
```
```powershell
cd frontend
npm install
npm start                                     # http://localhost:4200
```
No Docker? Use the `inmemory (no Docker)` launch profile: `dotnet run --project src/Agent.API --launch-profile "inmemory (no Docker)"`.

Everything in Docker (put keys in `.env`, copied from `.env.example`): `docker compose up --build` → UI on :4200, API on :5080.

### Sign in (development)
The login page issues development tokens (`POST /api/auth/dev-token`). Choose **Customer** to chat or **Admin** for the portal.
Production uses `Auth:Mode=Oidc` with an OAuth 2.0 / OIDC authority (e.g. Microsoft Entra ID).

### Synthetic test identities
| Agent | Verify with |
|---|---|
| Clinic | Alex **Morgan**, DOB **1985-04-12**, phone ends **1234** · Sam **Rivera**, 1990-09-30, **5678** · Jordan **Lee**, 1978-01-05, **9012** |
| Flourish | **taylor@example.com** / phone ends **4321** · **casey@example.com** / **8765** · discount codes `WELCOME10`, `FREESHIP` · delivery: US 5-digit ZIP (not `99xxx`) |

Example: *"I'm an existing patient and want an orthopedic appointment tomorrow around 11:30."* → verify → pick a slot → summary card → **Confirm** (or reply "yes") → real mock reference `APT-XXXXXXXX`.
Flourish orders end on a **simulated hosted payment page**; "Simulate successful payment" sends a signed webhook that completes the order.

## Tests
```powershell
dotnet test
```
33 tests: state machine, confirmation detection, masking, schema generation, mock concurrency (10 parallel bookings → 1 wins),
idempotency, and end-to-end API flows with a scripted LLM (clinic booking + duplicate confirm, LLM cannot self-confirm,
verification required, fabricated reference removal, cross-user/cross-tenant isolation, Flourish order → signed webhook, admin optimistic concurrency).

## Database migrations
```powershell
dotnet tool restore
dotnet ef migrations add <Name> --project src/Agent.Infrastructure --startup-project src/Agent.Infrastructure --output-dir Persistence/Migrations
```

## Project layout
```
src/Agent.Domain          entities, enums, workflow state machine
src/Agent.Shared          constants, UI block contract, masking, hashing
src/Agent.Application     engine: orchestrator, tool executor, services, guardrails, core prompt
src/Agent.Infrastructure  EF Core/PostgreSQL, Redis, LLM providers, extraction, background jobs
src/Agent.Clinic          clinic agent module (tools, prompt, guard, mock clinic system)
src/Agent.Flourish        Flourish agent module (tools, prompt, webhook, mock commerce system)
src/Agent.API             host: auth, RBAC, rate limits, REST, SignalR, admin, webhooks
frontend/                 Angular 20 customer chat + admin portal
tests/Agent.Tests         xUnit unit + integration tests
```

## Status and next steps
Done: engine, both agents (mock integrations), persistence, sessions, workflow/confirmation/idempotency, admin portal, RAG (in-process similarity), security baseline, tests.
Next: real API adapters once contracts arrive → OIDC identity provider → notification provider → Azure Container Apps + Key Vault deployment → pgvector for larger knowledge bases → voice channel → compliance review/BAAs.
