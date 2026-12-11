# Implementation Roadmap

| Item | Value |
|---|---|
| Status | Draft for review (Stage 2) |
| Date | 2026-12-11 |
| Related | [technical-specification.md](technical-specification.md) |

## How we work

- One phase at a time. Each phase needs approval before it starts.
- Every phase: objective → files → code → unit tests → integration tests → run tests → fix → update docs → report.
- A phase is not done while a critical test fails.
- Safety and security foundations start in Phase 1 and grow in every phase. They are not left to the end.
- Mocks are always labelled as mocks. A mocked booking is never reported as a real one.

---

## Phase 0: Assessment and specification (this stage)

**Deliverables:** `docs/*.md` (this set).
**Exit:** you approve the architecture, assumptions and open questions.

## Phase 1: Foundation

**Objective:** a runnable skeleton with typed state, DB, registry and safety foundations.

- Project layout (`app/…` as in the spec), `pyproject.toml`/`requirements.txt` with pinned versions, `.env.example`, `docker-compose.yml` (`db`, `api`, `worker`).
- Settings (pydantic-settings). Startup checks: no mock providers in production; required secrets present.
- SQLAlchemy async + psycopg 3. Alembic revision `0001`. LangGraph checkpointer `setup()`.
- `AgentState` and the core Pydantic models (`app/core/state.py`).
- Domain Registry with descriptor validation (empty domains are allowed).
- Structured logging + request ID middleware + the redactor (first version).
- Dev JWT auth + ownership dependency.
- Job queue (`outbox_jobs`) with `SKIP LOCKED` claim + leases.
- `/healthz`, `/readyz`.

**Tests:** settings validation, migration up/down/up, registry validation, job claim concurrency (2 workers, 1 job), redactor.
**Exit:** `docker compose up` works; tests pass.

## Phase 2: Universal agent, intent detection, routing

- LLM gateway (`app/core/llm.py`): `messages.parse` with Pydantic output, effort per node, refusal handling, usage logging, call budget.
- Graph v1: `ingest_message → understand → resolve_entities → route → clarify → respond`.
- Date/time resolver (user timezone, relative dates, ambiguity flags, DST-safe).
- Conversation API: create conversation, post message (`202` + run), SSE/poll run events.
- Stub LLM client for unit tests. Labelled routing dataset (~60 cases) for real-model evals.

**Tests:** routing (flower → florist, cardiologist → doctor, ambiguous → clarify, multi-intent, unsupported domain), date resolution table tests, real-model routing eval (needs API key).

## Phase 3: Shared booking lifecycle, authorization, confirmation

- Lifecycle state machine + transition table + `booking_events`.
- Revision `0002`. Confirmation service (`details_hash`, versioning, expiry, supersede).
- Authorize gate. Approve/reject API with `Idempotency-Key`.
- API idempotency records.

**Tests:** every valid/invalid transition, `CONFIRMED` impossible without verification (DB check + code), approval tied to hash/version, price change invalidates approval, owner-only approval.

## Phase 4: Florist domain + mock provider adapters

- Contracts + base adapter (timeouts, rate limit, circuit breaker, error mapping, validation).
- `mock_florist_a`, `mock_florist_b` with fault injection. `mock_payments`.
- Florist module: schemas, rules, tools, workflow template, alternatives.
- Graph: `plan`, `dispatch_tasks`, `discover`, `present_options`, `quote_and_hold`, `request_confirmation`, `authorize_gate`, `execute`, `verify` (first versions).
- Revision `0003` (holds, payments).

**Tests:** product search, quantity rules, availability, alternatives, address change, track/change/cancel, no order without confirmation, payment cannot proceed without authorization.

## Phase 5: Doctor domain + mock provider adapter

- `mock_clinic_a`. Doctor module: specialties, location search, slots, book, reschedule, cancel, details.
- Medical safety template. Sensitive field encryption.

**Tests:** doctor search, specialty filter, slots, alternatives, reschedule, cancel, no appointment without confirmation, no diagnosis/prescription (real-model eval + fixed template test).

## Phase 6: Idempotency, verification, recovery, compensation

- `booking_operations` lifecycle, reconciliation jobs, recovery table, saga/compensation offers.
- Revision `0004`.

**Tests:** repeated operation → one booking; concurrent confirms → one booking; `timeout_after_commit` → reconcile finds the booking, no duplicate; expired hold → reconfirm; partial multi-domain failure; verify mismatch → human.

## Phase 7: Persistent execution, workers, webhooks

- Worker service hardening: leases, dead-letter, graceful shutdown, resume after restart.
- Webhooks endpoint + processing (revision `0005`). Hold expiry job. Reminders (optional).

**Tests:** kill the worker mid-turn → resumes with no duplicate side effect; duplicate/out-of-order/replayed webhooks.

## Phase 8: Security, privacy, human intervention

- RLS + grants (revision `0006`), human intervention flow + admin API, preferences CRUD + deletion, data export/delete, rate limits, security headers, injection corpus.

**Tests:** cross-user access denied, provider secrets not exposed, medical data not in logs/LLM input, tool permissions server-side, injection corpus, handoff preserves state and resumes at the right node.

## Phase 9: Frontend + end-to-end

- React + TypeScript + Vite. Plain layout (until a design exists). Chat, option cards, confirmation card, progress/status badges, booking history, reschedule/cancel, "Needs attention" state, "Test provider" badge.
- Playwright e2e against the full stack with mock providers.

**Tests:** e2e flows for both domains; the success message appears only after verification; all status states render correctly.

## Phase 10: Observability, evaluations, production readiness

- OpenTelemetry tracing, Prometheus metrics, dashboards. Evaluation suite + regression gate in CI.
- Full final-validation checklist (master requirements, Stage 5). Risk register update.

---

## Main risks

| Risk | Mitigation |
|---|---|
| No real provider APIs | Contracts are provider-neutral. Real adapters are added per provider later. Mocks are clearly marked. |
| LLM misreads intent | Structured outputs + Pydantic validation + deterministic routing + clarification + eval suite. |
| Duplicate bookings on timeouts | Operation records, unique keys, client references, reconciliation before retry. |
| Unknown compliance rules | Minimal health data, configurable retention, open-items list in security.md. |
| In-process rate limiting with several API replicas | Move to a gateway or shared limiter before scaling out. |
| Postgres job queue throughput | `JobQueue` interface allows a later move to a broker. |
| Scope size | Strict phase gates. |
