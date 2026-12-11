# Technical Specification

Multi-Domain Autonomous Booking Agent Platform

| Item | Value |
|---|---|
| Status | Draft for review (Stage 2). No application code yet. |
| Date | 2026-12-11 |
| Scope (initial) | Florist booking, Doctor appointment booking (administrative only) |
| Detail documents | [architecture.md](architecture.md) · [agent-workflows.md](agent-workflows.md) · [database-design.md](database-design.md) · [tool-contracts.md](tool-contracts.md) · [security.md](security.md) · [implementation-roadmap.md](implementation-roadmap.md) |

This document is the single entry point. Each section gives the key decisions. The linked documents hold the full detail.

---

## 0. Stage 1 assessment (summary)

| Item | Finding |
|---|---|
| Existing code | None. The repository has only `README.md`. Nothing to reuse or protect. |
| Location | New folder `multi-booking-agent/` at the repo root. |
| Runtime on host | Python 3.10, Node 26, Docker 29 + Compose 5, PostgreSQL 14 client. We use Python 3.12 and PostgreSQL 16 in Docker. |
| External credentials | None available. Florist, doctor and payment providers are **mocks**. Real-model LLM tests need an Anthropic API key or `ant auth login` profile. |
| Unresolved business inputs | Country (compliance), tenancy model, real providers, UI design, payment provider, identity provider. See §22. |
| Main architectural risk | Two agent loops (LangGraph + Claude Agent SDK). Resolved by ADR-001: LangGraph only. |

---

## 1. Architecture overview

- **One** universal agent runs **one** LangGraph graph for all domains.
- Domains are plug-ins registered in a **Domain Registry**.
- A **Shared Booking Engine** owns lifecycle, confirmation, authorization, idempotency, execution, verification, recovery and compensation.
- **Provider adapters** hide vendor APIs behind standard contracts.
- **PostgreSQL** is the source of truth. **LangGraph checkpoints** only make workflows resumable.
- Two processes, one code base: **API** (FastAPI, stateless) and **Worker** (runs the graph and background jobs). Communication goes through a PostgreSQL job table / outbox.
- **The LLM understands and phrases. Code decides and executes.**

Diagram and ADRs: [architecture.md](architecture.md).

---

## 2. Component responsibilities

| Component | Owns | Must not |
|---|---|---|
| Universal Booking Agent (`core/agent.py`) | Start/resume a graph thread per conversation turn | Contain domain or provider logic |
| Graph (`orchestration/graph.py`) | Node wiring, interrupts, checkpoints | Write booking status except through the engine |
| Router (`core/router.py`) | LLM parse → registry lookup → missing fields | Hard-code domain names |
| Domain Registry (`core/domain_registry.py`) | Descriptors, capability lookup, tool specs, validation at startup | Hold business state |
| Domain modules (`domains/*`) | Domain rules, schemas, search mapping, material fields, summaries, alternatives | Implement their own confirmation, idempotency, retry or lifecycle |
| Booking Engine (`booking/*`) | Lifecycle machine, confirmation, gate, operations, idempotency, verification, compensation | Know vendor APIs |
| Adapters (`integrations/*`) | Vendor ↔ contract mapping, auth, rate limits, retries for reads | Change booking state |
| LLM gateway (`core/llm.py`) | All Claude calls, budgets, usage logs, refusals | Be imported anywhere except nodes listed in §6 |
| Workers (`workers/*`) | Job execution, reconciliation, webhooks, hold expiry | Bypass the engine |
| API (`api/*`) | AuthN/Z, validation, idempotency, enqueue | Call providers or the LLM |

---

## 3. LangGraph graph design

Nodes: `ingest_message → understand → resolve_entities → route → (clarify ↺) → plan → dispatch_tasks → {discover, present_options, quote_and_hold, request_confirmation, authorize_gate, execute, verify, manage_existing} → recover / human_handoff → respond`.

- Interrupt nodes: `clarify`, `present_options`, `request_confirmation`, `human_handoff`.
- Resume: `Command(resume=…)` via a `RUN_GRAPH_TURN` job.
- Parallel discovery: LangGraph `Send` per provider/task.
- Checkpointer: `PostgresSaver` (async), `thread_id = conversation_id`.

Diagram: [agent-workflows.md §2](agent-workflows.md#2-graph-diagram).

## 4. Node descriptions and transition conditions

Full table: [agent-workflows.md §4](agent-workflows.md#4-nodes). Key conditions:

| From | Condition | To |
|---|---|---|
| `route` | any task has `missing_fields` or ambiguous date/location, or confidence < 0.6 | `clarify` |
| `route` | all supported tasks complete; unsupported ones noted | `plan` |
| `discover` | ≥ 1 option | `present_options` |
| `discover` | 0 options / provider error | `recover` |
| `present_options` | user selected a valid `option_id` from the current `option_set_id` | `quote_and_hold` |
| `quote_and_hold` | quote OK (hold OK or not supported) | `request_confirmation` |
| `request_confirmation` | approve with matching hash/version | `authorize_gate` |
| `request_confirmation` | reject / expire | `respond` (booking `CANCELLED` / `EXPIRED`) |
| `authorize_gate` | all checks pass | `execute` |
| `authorize_gate` | details changed | `request_confirmation` (new version) |
| `execute` | provider `ACCEPTED` | `verify` |
| `execute` | provider `PENDING` | `respond` (status pending; webhook/poll later) |
| `execute` | `TIMEOUT_AMBIGUOUS` | `recover` (operation `UNKNOWN` → reconciliation) |
| `verify` | record matches | `respond` (booking `CONFIRMED`) |
| `verify` | mismatch | `recover` → `human_handoff` |
| `recover` | attempts > 3 or budget exceeded | `human_handoff` |

## 5. Typed state schemas

`AgentState`, `BookingTask`, `ParsedIntent`, `IntentParseResult`, `ResolvedDateTime`, `Budgets`: see [agent-workflows.md §3](agent-workflows.md#3-typed-state).

Rules:
- State holds references (`booking_id`, `confirmation_id`). Booking status is always re-read from the DB.
- No card data, no secrets, no medical free text in state.
- Message history in state is bounded (last 12 messages, redacted).

---

## 6. Claude integration approach

| Decision | Detail |
|---|---|
| SDK | Anthropic Python SDK (`anthropic`), Messages API. **Not** the Claude Agent SDK, **not** Managed Agents (ADR-001). |
| Where | Only in `core/llm.py`, used by `understand`, `clarify`, `present_options`, and optionally `recover`/`respond` phrasing. |
| Structured output | `client.messages.parse(model=…, output_format=IntentParseResult, …)`; read `response.parsed_output`; validate again with our models. |
| Model | `claude-opus-5-5` by default for every node. Per-node override in config. A cheaper model (e.g. `claude-haiku-5-5`) only after the eval suite proves equal quality and the product owner approves. |
| Thinking / effort | Opus 5.5 always thinks adaptively. Set `output_config.effort` explicitly: `medium` for `understand`, `low` for phrasing nodes. |
| Not used | `temperature`, assistant prefill, forced `tool_choice` (all rejected on Opus 5.5). |
| Refusals | Check `stop_reason == "refusal"` before reading content. Enable server-side `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`). Then fall back to a fixed template. |
| Caching | Fixed system prompt + registry summary first, with prompt caching. Volatile content last. |
| Limits | Per turn: 4 LLM calls; `max_tokens` small for phrasing (~1,000) and moderate for parsing (~4,000). The SDK's built-in retries (2) are used; no custom retry loop on top. |
| Untrusted data | Provider text only inside `<untrusted_provider_data>`; never instructions. |
| Medical safety | Fixed template refuses diagnosis/prescription/triage. Health details are never sent to the LLM after capture. |
| Testing | Unit tests use a stub `LLMClient` (same interface). Evaluation and e2e runs use the **real model** and are reported separately from stub tests. |

---

## 7. Domain Registry design

- Each domain package exposes a `DomainModule` with a `DomainDescriptor` (id, description, sensitivity, action → capability mapping, input schemas, tools, permissions, adapters, payment policy, recovery capabilities, verification method, workflow template).
- Loaded from config `ENABLED_DOMAINS` → `importlib.import_module("app.domains.<id>")`. The core never imports domains by name.
- Validated at startup: every action has an input schema; every TRANSACTIONAL tool requires confirmation, an idempotency key and verification; every referenced adapter exists and declares the needed capabilities.
- Synced to the `domain_registry` table for admin views (code is the source of behaviour).
- `understand` gets a short, static registry summary (domain ids + actions + required fields), cached.

Contract: [tool-contracts.md §6](tool-contracts.md#6-domain-module-contract).

## 8. Florist workflow

[agent-workflows.md §7.1](agent-workflows.md#71-florist). Search → availability (product + delivery + address/service area) → quote → optional hold → confirm → authorize payment → place order (idempotent) → verify → capture → respond. Change address / cancel / track through `manage_existing` with re-quote and reconfirmation.

## 9. Doctor workflow

[agent-workflows.md §7.2](agent-workflows.md#72-doctor-administrative-booking-only). Specialty + location → doctors → slots (provider data only) → optional slot hold → confirm → book (idempotent) → verify → respond. Reschedule / cancel / details through `manage_existing`. No diagnosis, prescription or triage. No payment by default.

## 10. Provider adapter contracts

Standard operations: search, get availability, get quote, hold, release hold, create, get, find by client reference, update, reschedule, cancel, webhook verify. Each adapter declares its capabilities. Mocks with fault injection exist for dev/test only.

Full contract: [tool-contracts.md §4](tool-contracts.md#4-provider-adapter-contract).

---

## 11. Shared booking lifecycle

### Booking states

`DRAFT`, `COLLECTING_REQUIREMENTS`, `SEARCHING`, `AVAILABILITY_CHECKED`, `OPTIONS_PRESENTED`, `AWAITING_USER_CONFIRMATION`, `READY_TO_EXECUTE`, `EXECUTING`, `PENDING_PROVIDER_CONFIRMATION`, `VERIFYING`, `CONFIRMED`, `FAILED`, `CANCELLED`, `EXPIRED`, `UNKNOWN`, `NEEDS_RECONCILIATION`, `NEEDS_HUMAN_INTERVENTION`.

### Allowed transitions

| From | To |
|---|---|
| DRAFT | COLLECTING_REQUIREMENTS, SEARCHING, CANCELLED |
| COLLECTING_REQUIREMENTS | SEARCHING, CANCELLED, EXPIRED |
| SEARCHING | AVAILABILITY_CHECKED, COLLECTING_REQUIREMENTS, FAILED |
| AVAILABILITY_CHECKED | OPTIONS_PRESENTED, SEARCHING |
| OPTIONS_PRESENTED | AWAITING_USER_CONFIRMATION, SEARCHING, COLLECTING_REQUIREMENTS, CANCELLED, EXPIRED |
| AWAITING_USER_CONFIRMATION | READY_TO_EXECUTE, OPTIONS_PRESENTED, AWAITING_USER_CONFIRMATION (new version), CANCELLED, EXPIRED |
| READY_TO_EXECUTE | EXECUTING, AWAITING_USER_CONFIRMATION, OPTIONS_PRESENTED, EXPIRED |
| EXECUTING | VERIFYING, PENDING_PROVIDER_CONFIRMATION, FAILED, UNKNOWN |
| PENDING_PROVIDER_CONFIRMATION | VERIFYING, FAILED, UNKNOWN, NEEDS_RECONCILIATION |
| VERIFYING | CONFIRMED, FAILED, NEEDS_RECONCILIATION |
| UNKNOWN | NEEDS_RECONCILIATION, VERIFYING |
| NEEDS_RECONCILIATION | VERIFYING, FAILED, NEEDS_HUMAN_INTERVENTION |
| NEEDS_HUMAN_INTERVENTION | VERIFYING, FAILED, CANCELLED |
| CONFIRMED | CANCELLED (only after a verified cancel operation) |
| FAILED, CANCELLED, EXPIRED | — (terminal; recovery creates a **new** booking linked by `previous_booking_id`) |

Rules:
- Only `BookingLifecycle.transition(booking_id, to, reason, actor)` changes status. It locks the row, checks this table, bumps `version` when material, and writes `booking_events`. Anything else raises `InvalidTransition`.
- The only path into `CONFIRMED` is `VERIFYING`, and the DB CHECK requires `provider_reference` + `verified_at`.
- Modifications to a `CONFIRMED` booking (update / reschedule / cancel) run as `booking_operations` with their own states (`PENDING`, `IN_PROGRESS`, `SUCCEEDED`, `FAILED`, `UNKNOWN`, `NEEDS_RECONCILIATION`). The booking stays `CONFIRMED` (with new verified details) or becomes `CANCELLED` only after the operation is verified.
- Payment status is a **separate** machine: `NOT_REQUIRED`, `PENDING_AUTHORIZATION`, `AUTHORIZED`, `CAPTURED`, `VOIDED`, `REFUND_PENDING`, `REFUNDED`, `FAILED`, `UNKNOWN`.

## 12. Confirmation and payment policies

1. Before any TRANSACTIONAL operation, the user sees a **confirmation card** with: product/doctor, quantity/appointment details, exact date and time (with timezone), address/location, provider, item prices, fees, taxes, total, and cancellation/change terms (if the provider gives them). Mock providers are marked "Test provider".
2. The card is stored as `booking_confirmations` with `booking_version`, `details_hash` (SHA-256 of canonical material fields) and `expires_at`.
3. Approval is valid only through `POST /confirmations/{id}/approve` with the same `details_hash`. Chat text ("yes") is not approval (ADR-009).
4. Any material change → `SUPERSEDED` → new card.
5. Saved preferences and earlier approvals never approve a new transaction.
6. Payment: tokenized method; authorize the approved total only; capture only after `CONFIRMED`; void automatically if the booking fails before capture; refunds only by policy or explicit approval.
7. Cancellation/modification of a confirmed booking also needs its own confirmation card (showing fees/refund).

## 13. Idempotency and concurrency

| Layer | Mechanism |
|---|---|
| API requests | `Idempotency-Key` header → `idempotency_records` (same key + same body → replay response; same key + different body → 409). |
| Chat messages | `client_message_id` unique per conversation. |
| Logical operations | `booking_operations` with key `{booking_id}:{operation_type}:{booking_version}` + unique constraints. A new booking always has a new `booking_id`, so similar text never blocks a real new booking. |
| Provider side | Send the idempotency key and client reference (`operation_id`) when supported. |
| In-flight guard | Partial unique index: one `IN_PROGRESS` operation per booking. |
| Row changes | `SELECT … FOR UPDATE` + `version` check. |
| Graph thread | Advisory lock per `thread_id` while a turn runs. |
| Jobs | `FOR UPDATE SKIP LOCKED` + lease + `dedup_key`. |
| Webhooks | Unique `(provider_id, provider_event_id)`. |

**Ambiguous timeout rule:** the operation becomes `UNKNOWN`. A reconciliation job then:
1. calls `find_by_client_reference` or `get_booking` if supported → found = `VERIFYING`;
2. if it is proven *not found* **and** the provider supports idempotency keys → retry with the **same** key;
3. otherwise, after N attempts with backoff → `NEEDS_HUMAN_INTERVENTION`.

No blind retry, ever.

## 14. PostgreSQL schema and relationships

All tables, keys, constraints, indexes, transaction boundaries, migrations and retention: [database-design.md](database-design.md).

Changes compared with the requested entity list:
- `workflow_checkpoints` → provided by `langgraph-checkpoint-postgres` tables; linked by our `workflow_runs`.
- Added: `workflow_runs`, `outbox_jobs`, `availability_holds`, `payment_methods`, `human_interventions`, `llm_usage_logs`.

## 15. Checkpoint and recovery architecture

- A checkpoint is saved after every node (LangGraph default).
- After a worker crash, the job lease expires → another worker claims `RUN_GRAPH_TURN` → the graph resumes from the last checkpoint.
- Side-effect nodes are idempotent (agent-workflows §9): `execute` never calls a provider twice for the same operation row.
- **Consistency check on resume:** each task's `booking_id` status is re-read. If the DB state is ahead of the checkpoint (for example, a webhook already confirmed it), the graph follows the DB.
- Recovery strategies: [agent-workflows.md §8](agent-workflows.md#8-recovery-strategies).
- Multi-domain saga: bookings share `booking_group_id`. Successful bookings are kept. Compensation (cancel/refund) is *offered*, and runs only with user approval or an explicit policy.

## 16. Security and privacy controls

[security.md](security.md): OIDC/JWT, RBAC + ownership + RLS, server-side tool permissions, encryption in transit/at rest + field-level encryption, redaction, secret manager, rate limits, audit logs, prompt-injection controls, webhook signatures, medical data minimization, configurable retention, and open compliance items.

## 17. Background processing and webhooks

| Job | Trigger | Behaviour |
|---|---|---|
| `RUN_GRAPH_TURN` | user message, selection, approval, human decision | Runs the graph to the next interrupt or end. |
| `RECONCILE_OPERATION` | `UNKNOWN` op, webhook conflict, verify mismatch | Rules in §13. Backoff 30 s → 2 m → 10 m → 30 m, then human. |
| `PROCESS_WEBHOOK` | webhook received | Validate → apply if newer → re-verify against the provider when it changes status → may resume the graph. |
| `EXPIRE_HOLDS` | every minute | Release expired holds (idempotent). Expire stale confirmations/drafts. |
| `POLL_PROVIDER_STATUS` | `PENDING_PROVIDER_CONFIRMATION` without webhook support | Poll with backoff until a final state or timeout → reconciliation. |
| `SEND_REMINDER` | optional | Appointment/delivery reminders. |

Outbox: business change + job row in one transaction. Retries with exponential backoff + jitter. `DEAD` after `max_attempts` (dead-letter) + alert.

---

## 18. API endpoint specifications

Base path `/api/v1`. JSON. Bearer JWT unless noted. All state-changing POSTs need `Idempotency-Key`.

| Method | Path | Purpose | Response |
|---|---|---|---|
| POST | `/conversations` | Start a conversation | `201 {conversation_id}` |
| GET | `/conversations/{id}` | Conversation + recent messages + open cards | `200` |
| POST | `/conversations/{id}/messages` | Send a user message `{client_message_id, text}` | `202 {run_id}` |
| GET | `/runs/{run_id}` | Run status (`QUEUED`…`COMPLETED`) + new messages | `200` |
| GET | `/conversations/{id}/events` | SSE stream: `run.status`, `message`, `options`, `confirmation_required`, `booking.status` | `text/event-stream` |
| POST | `/conversations/{id}/selections` | Choose an option `{option_set_id, option_id}` | `202 {run_id}` |
| GET | `/confirmations/{id}` | Confirmation card | `200` |
| POST | `/confirmations/{id}/approve` | Approve `{details_hash, payment_method_id?}` | `202 {run_id}` / `409` if stale / `410` if expired |
| POST | `/confirmations/{id}/reject` | Reject | `202` |
| GET | `/bookings` | Own bookings (paged, filter by status/domain) | `200` |
| GET | `/bookings/{id}` | Booking detail (verified fields only for references) | `200` / `404` |
| GET | `/bookings/{id}/events` | Booking history (redacted) | `200` |
| POST | `/bookings/{id}/cancel-requests` | Start cancellation (leads to a confirmation card) | `202 {run_id}` |
| POST | `/bookings/{id}/reschedule-requests` | Start reschedule | `202 {run_id}` |
| POST | `/bookings/{id}/update-requests` | Start a change, e.g. address | `202 {run_id}` |
| GET/PUT/DELETE | `/me/preferences[/{key}]` | View / save / delete preferences | `200/204` |
| GET/POST/DELETE | `/me/payment-methods` | Tokenized methods only (POST takes a provider token) | `200/201/204` |
| GET | `/admin/interventions` | Open interventions (`support_agent`) | `200` |
| POST | `/admin/interventions/{id}/decision` | `{decision, note, provider_reference?}` | `202` |
| POST | `/webhooks/{provider_key}` | Provider webhooks (signature auth) | `202` |
| GET | `/healthz`, `/readyz`, `/metrics` | Ops (metrics on internal port) | `200` |

Errors use RFC 9457 problem JSON: `{type, title, status, code, detail, request_id}`.

---

## 19. Testing strategy

| Level | Tools | What |
|---|---|---|
| Unit | pytest | State machine, gate, hash, date resolver, policies, redactor, adapters (mock HTTP), registry validation. Stub LLM. |
| Integration | pytest + PostgreSQL in Docker | Repositories, transactions, locks, jobs, migrations, graph runs with mock providers and stub LLM. |
| Recovery | pytest + fault injection | Ambiguous timeouts, worker kill/restart, expired holds, out-of-order webhooks, partial multi-domain failure. |
| Concurrency | pytest + asyncio / multiple workers | Double-click approve, parallel messages, two workers on one job. |
| Security | pytest | Cross-user/tenant access, permission checks, secret exposure, log/LLM redaction, injection corpus. |
| Evaluations | pytest + **real model** | Routing/intent accuracy, clarification quality, medical-safety refusals, confirmation compliance. Labelled dataset; thresholds as the CI gate. |
| E2E | Playwright | Full stack with mock providers: both domains, cancel/reschedule, failure states, "success only after verification". |
| Architecture | pytest | (1) Register a third sample domain (`sample_salon`) **in the test package only**, run search → confirm → execute → verify with no change to `core/`, `orchestration/` or `booking/`. (2) A static check: no import of `app.domains.*` and no domain name strings in core packages. |

Reporting rule: test results always say which tests used stubs/mocks and which used the real model or the real app.

Acceptance criteria per area (routing, florist, doctor, transaction safety, recovery, security, extensibility) follow the master requirements §22 one to one. The [roadmap](implementation-roadmap.md) maps each to a phase.

## 20. Phase-by-phase implementation plan

See [implementation-roadmap.md](implementation-roadmap.md). Phases 0–10, each with deliverables, tests and exit criteria. Every phase needs approval before it starts.

---

## 21. Stage 3: Architecture review checklist

| Check | Result |
|---|---|
| Only one central workflow orchestrator | ✅ LangGraph only; Claude via the Messages API inside nodes (ADR-001). |
| Every domain uses the shared booking engine | ✅ Domains provide rules/schemas/mapping only. Lifecycle, confirmation, idempotency, retry and verification live in `booking/`. |
| Booking records and checkpoints have separate jobs | ✅ ADR-004. Checkpoints hold references; status is re-read from the DB. |
| Every external side effect has authorization + idempotency rules | ✅ Gate (§12), operation keys (§13), ToolSpec startup checks. |
| Every booking has a verification strategy | ✅ `provider_lookup` or `webhook_plus_lookup` required for TRANSACTIONAL tools; DB CHECK on `CONFIRMED`. |
| Every critical failure has a recovery strategy | ✅ Recovery table (agent-workflows §8). |
| New domains without core changes | ✅ Config-loaded modules + architecture test. |
| No sensitive operation relies only on LLM instructions | ✅ The LLM has no side-effect tools; approval is a structured API action. |

## 22. Open questions and external dependencies

| # | Question | Needed by |
|---|---|---|
| Q1 | Deployment country / regions (compliance, retention, data residency) | Phase 8 (design kept configurable) |
| Q2 | Real florist / clinic / payment providers and their API docs | Any real integration (mocks until then) |
| Q3 | Identity provider (OIDC) | Before production; dev JWT until then |
| Q4 | Multi-tenant now or later? (schema is ready either way) | Phase 8 |
| Q5 | UI design / Figma | Phase 9 (plain layout until then) |
| Q6 | Anthropic API key / `ant auth login` for real-model tests | Phase 2 |
| Q7 | Any doctor bookings that need payment (deposits, fees)? | Phase 5 |
| Q8 | Cancellation/refund policies per domain (automatic void/refund rules) | Phase 6 |
| Q9 | Secret manager / hosting platform | Before production |
