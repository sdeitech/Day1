# Architecture

Multi-Domain Autonomous Booking Agent Platform

| Item | Value |
|---|---|
| Status | Draft for review (Stage 2) |
| Date | 2026-12-11 |
| Related | [technical-specification.md](technical-specification.md), [agent-workflows.md](agent-workflows.md), [database-design.md](database-design.md), [tool-contracts.md](tool-contracts.md), [security.md](security.md), [implementation-roadmap.md](implementation-roadmap.md) |

---

## 1. Guiding rule

**One universal agent. One orchestration engine (LangGraph). Many plug-in domains. One shared transaction and recovery system.**

The LLM helps to *understand* and *phrase*. Python code *decides* and *executes*.

- The LLM turns user text into validated, structured data (Pydantic).
- Deterministic code checks it, picks capabilities from the Domain Registry, calls providers, changes lifecycle states, and writes to the database.
- The LLM is never given a tool that has a side effect (it cannot book, pay, cancel or change state).

---

## 2. System context

```text
                 ┌──────────────────────────┐
  User ───────▶  │  React web app (SPA)     │  no secrets, no provider logic
                 └────────────┬─────────────┘
                              │ HTTPS / REST + SSE
                 ┌────────────▼─────────────┐
                 │  FastAPI API service      │  auth, validation, rate limit,
                 │  (stateless)              │  idempotency, enqueue jobs
                 └────────────┬─────────────┘
                              │ PostgreSQL (outbox / job table)
                 ┌────────────▼─────────────┐
                 │  Worker service           │  runs the ONE LangGraph graph,
                 │  (LangGraph + Booking     │  reconciliation, webhooks,
                 │   Engine + Adapters)      │  hold expiry, retries
                 └──┬──────────┬──────────┬─┘
                    │          │          │
         Claude API │  Provider APIs      │ Payment provider (tokenized)
       (Anthropic   │  (florist, doctor:  │ (mock in dev)
        Python SDK) │   mocks in dev)     │
                    ▼
                 PostgreSQL 16: business data (source of truth)
                               + LangGraph checkpoints (resumable workflow)
```

Two deployable processes share one code base and one database:

1. **API service.** It handles HTTP only. It never calls providers or the LLM directly. It writes a job row and returns `202 Accepted`.
2. **Worker service.** It picks up jobs (`SELECT … FOR UPDATE SKIP LOCKED`) and runs the graph, reconciliation, webhook processing and hold expiry.

Why this split: a long booking must not depend on one open HTTP request. A crashed worker loses nothing: the job is retried, and the graph resumes from its last checkpoint.

---

## 3. Components

| Component | Package | Responsibility | Uses LLM? |
|---|---|---|---|
| Universal Booking Agent | `app/core/agent.py` | Entry point for a conversation turn. Starts/resumes the graph thread. | No (it runs the graph) |
| Orchestration graph | `app/orchestration/graph.py` | The single LangGraph `StateGraph`. Owns state, transitions, checkpoints, interrupts. | Some nodes |
| Intent & Domain Router | `app/core/router.py` | LLM structured parse → deterministic registry lookup → missing-field check. | Parse step only |
| Domain Registry | `app/core/domain_registry.py` | Holds every domain's descriptor, capabilities, schemas, policies, adapters. | No |
| Domain modules | `app/domains/<domain>/` | Domain rules, schemas, search mapping, material fields, summaries. | No |
| Planner | `app/orchestration/planner.py` | Builds an execution plan from intents + registry workflow templates. | No |
| Shared Booking Engine | `app/booking/` | Lifecycle state machine, confirmation, authorization gate, idempotency, execution, verification, compensation. | No |
| Recovery | `app/orchestration/recovery.py` | Failure classification → recovery strategy table. | No (LLM may phrase the message) |
| Human handoff | `app/orchestration/human_handoff.py` | Pause, record reason, wait for an authorized human, resume. | No |
| Provider adapters | `app/integrations/` | Vendor API ↔ standard contracts. Declared capabilities. Mock adapters for dev. | No |
| Memory | `app/memory/` | Conversation, booking history, preferences, checkpointer wiring. | No |
| Security | `app/security/` | AuthN, AuthZ (RBAC + ownership), tool permissions, redaction, encryption. | No |
| Observability | `app/observability/` | Structured logs, OpenTelemetry traces, Prometheus metrics, audit log. | No |
| Workers | `app/workers/` | Job loop, reconciliation, webhooks, hold expiry, reminders. | No |
| LLM gateway | `app/core/llm.py` (new file, see ADR-007) | The only place that calls the Claude API. Model choice per node, limits, usage logging, refusal handling. | Yes |

---

## 4. Request flow (happy path, summary)

1. The user sends a message. The API stores it and enqueues `RUN_GRAPH_TURN`. It returns `202` with a `run_id`.
2. The worker resumes the conversation's graph thread.
3. **Understand** (LLM, structured output) → **Resolve** dates/locations (code) → **Route** via registry (code).
4. Missing data → **Clarify** (graph `interrupt`, waits for user).
5. **Plan** → **Discover** (parallel provider calls) → **Present options** (interrupt, user selects).
6. **Quote + hold** → **Request confirmation**. The system stores a confirmation record bound to a hash of the exact details. Then it interrupts.
7. The user presses **Confirm**. This is a structured API call, not chat text. The worker resumes.
8. **Authorize gate** (code): confirmation valid, details hash unchanged, permissions, payment authorization.
9. **Execute** (idempotent provider call) → **Verify** (read the provider record) → `CONFIRMED`.
10. **Respond** with the verified provider reference.

The frontend gets progress through Server-Sent Events (SSE), or by polling the run.

Full node-by-node design: [agent-workflows.md](agent-workflows.md).

---

## 5. Architecture Decision Records (ADRs)

### ADR-001: One orchestrator (LangGraph). No Claude Agent SDK.

- **Decision.** LangGraph owns all workflow state, transitions, checkpoints and recovery. Claude is called only inside specific nodes, through the Anthropic Python SDK (Messages API).
- **Why not the Claude Agent SDK?**
  - It is Claude Code packaged as a library. It runs its *own* agent loop, with its own tools, sessions and permissions. With LangGraph, that makes two autonomous loops, which the requirements forbid.
  - Its built-in tools (file read/write, bash, web) are not needed here, and they widen the attack surface.
  - It adds runtime weight (a CLI runtime inside the worker).
- **Why not Claude Managed Agents?** Anthropic would host the agent loop. Again, that is a second orchestrator outside LangGraph. It is also not eligible today for zero-data-retention / HIPAA BAA coverage, which matters for the doctor domain.
- **Revisit when:** a future node needs open-ended, multi-step tool exploration that a fixed graph cannot express.

### ADR-002: The LLM never calls side-effect tools

- The LLM returns *structured data* only (intent parse, clarification text, option phrasing).
- Capability → tool mapping is deterministic, from the Domain Registry.
- If a later version lets the LLM pick tools, it gets **read-only** tools only. Side-effect tools stay behind the Booking Engine gate.

### ADR-003: Structured outputs, not forced tool calls

- Intent parsing uses `client.messages.parse(..., output_format=<PydanticModel>)`. `response.parsed_output` is already validated.
- Forced `tool_choice` (`any` / `tool`) returns HTTP 400 on Claude Opus 5.5, so we do not rely on it.
- Every result is validated again by our own Pydantic models before use.

### ADR-004: PostgreSQL is the source of truth. Checkpoints only resume work.

- Booking records, operations, confirmations and payments live in normal tables. Lifecycle changes go only through the Booking Engine.
- LangGraph checkpoints (`langgraph-checkpoint-postgres`) hold the graph position and working state.
- On resume, the graph **re-reads** booking status from the business tables. A checkpoint can never mark a booking confirmed.

### ADR-005: PostgreSQL job queue + transactional outbox (no Redis/Celery at first)

- Jobs are rows in `outbox_jobs`. They are written in the same DB transaction as the business change, and consumed with `FOR UPDATE SKIP LOCKED`.
- This gives exactly one source of truth, atomic "change + enqueue", and one less service to run.
- **Revisit when:** job throughput is above roughly a few hundred jobs per second. Then move to a broker behind the same `JobQueue` interface.

### ADR-006: Provider adapter pattern with declared capabilities

- Every provider is an adapter that implements standard Pydantic contracts and declares what it supports (e.g. `supports_hold=False`, `supports_idempotency_key=True`).
- The engine reads these flags to choose the safe path (for example, whether a retry after a timeout is allowed).
- Mock adapters live in `app/integrations/providers/mock/`. They are loaded only when `APP_ENV` is `dev` or `test`. Their references start with `MOCK-`, and they can never be enabled in production (startup check).

### ADR-007: One LLM gateway module

- `app/core/llm.py` is the only module that imports `anthropic`.
- It handles model choice per node, effort level, timeouts, token limits per run, usage logging, refusal handling and redaction of inputs.
- Default model: `claude-opus-5-5` for all nodes. The model and effort are set per node in config, so a cheaper model (for example `claude-haiku-5-5` for simple parsing) can be switched on later. This happens only after the evaluation suite shows that quality holds, and only with the product owner's approval.
- Claude Opus 5.5 notes we must respect: adaptive thinking is always on (we set `output_config.effort` explicitly, because its default is `medium`); no `temperature`; no assistant prefill; check `stop_reason == "refusal"` before reading content; enable server-side `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) so a refusal can fall back safely.

### ADR-008: No LangChain at first

- LangGraph is used directly with the Anthropic SDK. LangChain adds no needed integration here.
- **Revisit when:** a concrete integration (for example a vector store for a provider catalog) would save real work.

### ADR-009: Explicit confirmation is a structured action, not chat text

- Booking is approved only through `POST /confirmations/{id}/approve`, with the `details_hash` the user saw.
- A typed "yes" in chat does not approve anything. The agent answers by showing the confirmation card again.
- This removes the risk of the LLM misreading consent.

### ADR-010: Single deployable code base, two processes

- One Python package. It runs as `api` and as `worker`.
- No microservices at this stage.

---

## 6. Technology choices

| Layer | Choice | Note |
|---|---|---|
| Language | Python 3.12 (in Docker) | Host has 3.10. Docker image keeps the version consistent. |
| API | FastAPI + Uvicorn | Async. |
| Validation | Pydantic v2, pydantic-settings | All boundaries. |
| Orchestration | LangGraph + `langgraph-checkpoint-postgres` | One graph. |
| LLM | Anthropic Python SDK (`anthropic`) | Messages API, structured outputs. |
| DB | PostgreSQL 16 | Docker Compose service. |
| DB access | SQLAlchemy 2 (async) + psycopg 3 | One driver, shared with the LangGraph checkpointer. |
| Migrations | Alembic | Every schema change. |
| HTTP client | httpx (async) | Provider adapters. |
| Frontend | React + TypeScript + Vite | Plain, simple layout (no Figma yet). |
| Tests | Pytest, pytest-asyncio, Playwright | See testing strategy. |
| Logs / traces / metrics | structlog (JSON), OpenTelemetry, Prometheus client | LangSmith optional, never required. |
| Containers | Docker + Docker Compose | `api`, `worker`, `db`, `web`. |

Exact package versions will be pinned in Phase 1, after checking the current releases.

---

## 7. Assumptions (need confirmation)

| # | Assumption | Impact if wrong |
|---|---|---|
| A1 | No real florist, doctor or payment provider APIs yet. All providers are **mocks**, clearly labelled. | A real adapter is needed per provider. The contracts stay the same. |
| A2 | Deployment country is **unknown**. We design for strict rules (minimal health data, encryption, audit, retention controls). | The compliance checklist must be finished once the country is known (see [security.md](security.md)). |
| A3 | Multi-tenancy: **one tenant now**, but every business table has `tenant_id` from day one. | Turning on more tenants later needs no schema change. |
| A4 | Authentication uses an external OIDC/JWT provider in production. Dev uses a local JWT issuer. | Only `app/security/authentication.py` changes. |
| A5 | Doctor appointments have **no payment** by default (`payment_status = NOT_REQUIRED`). Florist orders use authorize-then-capture. | A per-domain policy flag. No core change. |
| A6 | The user's timezone comes from their profile. If it is unknown, the agent asks. | — |
| A7 | No Figma design exists. The frontend uses a plain, clean layout until a design is given. | UI restyle only. |
| A8 | An Anthropic API key (or `ant auth login` profile) will be available for real-model tests. | Without it, only stub-LLM tests can run. |

---

## 8. Unsupported domains

The router can detect intents for domains that are not registered (for example "restaurant"). The agent says clearly that the domain is not supported yet, and goes on with the supported parts, after telling the user. It never makes up a provider for an unknown domain.
