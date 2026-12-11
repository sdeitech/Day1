# Operational Playbook

Enterprise operations runbook for the Interactive Booking Agent
(clinic / hotel / florist domains). Companion to
`Architecture_Design.md` (how it's built) and
`Security_Considerations.md` (what controls exist); this document is
about **running it** — deploying, observing, responding to incidents,
and recovering. Every control and limitation named here is cross-checked
against the actual code; where this project's current state falls short
of the enterprise bar, that gap is called out explicitly rather than
described as done.

## 1. Service overview

| | |
|---|---|
| Entry points | CLI (`backend/cli.py`), Web/API (`backend/webapp.py` → `booking_agent.web:app`), same core via Docker |
| Core dependency | One externally-hosted LLM provider, reached through LiteLLM (`LLM_MODEL`) |
| State | In-memory only, per process (`sessions: dict[str, core.agent.Agent]` in `web.py`) — **no persistence, no external store** |
| Data classification | Demonstration/synthetic only (see Security_Considerations.md § Patient/customer data protection) |
| Current readiness | Local / internal-demo grade. Internet-facing or regulated-data deployment requires the hardening in §7 first. |

## 2. Roles and ownership

This is a single-team internal project; define these before any
real deployment, not after an incident:

- **Service owner** — accountable for uptime, cost, and the
  decision to change `LLM_MODEL`/provider.
- **On-call** — first responder to alerts (see §5); needs access to
  logs, the deployment target, and provider-status pages.
- **LLM provider account owner** — holds the API key(s) and billing
  relationship; only this role rotates keys (§4.3).

Today, none of these roles are formally assigned — this is a named
gap, not an assumption of "someone will handle it."

## 3. Deployment

### 3.1 Pre-deployment checklist

- [ ] `backend/.env` (or the deployment target's secret store) has
      `LLM_MODEL` set and the matching provider key present —
      verify with `Settings.has_llm_credential` semantics, not a guess
      (see Configuration_and_Runtime_Setup.md).
- [ ] `pytest -q` passes (currently 71/71) and `ruff check` is clean.
- [ ] Frontend builds (`npm run build`) with no new `npm audit`
      findings beyond the disclosed `vite-plugin-pwa` build-time ones
      (Security_Considerations.md § React frontend).
- [ ] `BOOKING_AGENT_API_KEYS` is set to one or more real random keys
      — without it, the web API has **no authentication at all**
      (§7.1). This is opt-in by design, so it is easy to forget.
- [ ] `BOOKING_AGENT_CORS_ORIGINS` is set to the real frontend
      origin(s) — the default (unset) restricts CORS to the local
      Vite dev server origins only, which is safe but will also
      silently block a real deployed frontend until set correctly.
- [ ] `BOOKING_AGENT_RATE_LIMIT_PER_MINUTE`,
      `BOOKING_AGENT_SESSION_TTL_SECONDS`, and
      `BOOKING_AGENT_MAX_SESSIONS` are tuned for expected real traffic,
      not left at demo defaults (30/min, 30 min TTL, 500 sessions).
- [ ] `BOOKING_AGENT_MAX_ITERATIONS` is set deliberately, not left at
      the default without considering per-conversation LLM cost (§6).

### 3.2 Deploying

```bash
# Build (from repo root, so Docker sees both backend/ and frontend/)
docker build -t booking-agent:<version-tag> .

# Run (web mode)
docker run -d --name booking-agent \
  --env-file backend/.env \
  -p 8000:8000 \
  --restart unless-stopped \
  --entrypoint python booking-agent:<version-tag> \
  webapp.py --host 0.0.0.0 --port 8000
```

There is currently **no CI/CD pipeline, container registry push, or
orchestrator manifest (Kubernetes/ECS/etc.)** in this repository — tag
and push the image to your organization's registry, and adapt the
`docker run` above into your platform's deployment primitive
(Deployment, task definition, …) before relying on this in production.
`--restart unless-stopped` is the minimum crash-recovery behavior
available at the single-container level; it is not a substitute for
an orchestrator's health-checked rolling deploy.

### 3.3 Rollback

The image is tagged per version (`<version-tag>` above); state is not
persisted, so rollback is simply:

```bash
docker stop booking-agent && docker rm booking-agent
docker run -d --name booking-agent --env-file backend/.env -p 8000:8000 \
  --restart unless-stopped --entrypoint python booking-agent:<previous-tag> \
  webapp.py --host 0.0.0.0 --port 8000
```

Because sessions are in-memory only, **rollback or restart drops all
in-flight conversations** — there is no session migration. This is a
named limitation (also in Known_Limitations.md), not something this
runbook works around; communicate it to users before planned restarts
if the deployment is user-facing.

### 3.4 Changing the LLM provider/model

Change `LLM_MODEL` and the matching provider key, then restart the
process/container — no code or image rebuild is required (this is the
entire point of the LiteLLM integration; see Framework_Selection.md).
Always validate a provider/model change in a non-production
environment first: different providers can have different latency,
cost, and occasionally different tool-calling reliability
characteristics, none of which this project has benchmarked beyond
Anthropic and OpenAI (Known_Limitations.md).

## 4. Secrets management

### 4.1 What exists today

- The provider API key is read from the process environment
  (`.env` via `python-dotenv` locally, or `--env-file`/`-e` for
  Docker) and passed to LiteLLM; this project's own code never logs
  or persists it (Security_Considerations.md § API credential
  management).

### 4.2 Enterprise gap

- There is **no integration with a secrets manager** (Vault, AWS
  Secrets Manager, Azure Key Vault, etc.) — `.env`/`--env-file` is
  adequate for local/demo use only. Before production, inject the key
  via your platform's secret-mounting mechanism instead of a file on
  disk or a plain `-e` flag in a shell history.

### 4.3 Key rotation procedure

1. Issue a new key with the LLM provider.
2. Update the secret store (or `.env`/deployment env) with the new
   value.
3. Restart the service (no code change needed; sessions are dropped,
   per §3.3 — schedule during low traffic).
4. Revoke the old key at the provider only after confirming the new
   one works (one successful conversation, or at minimum a
   provider-side auth success rather than the auth-error smoke test
   described in Configuration_and_Runtime_Setup.md).
5. There is no automatic dual-key/zero-downtime rotation in this
   project; design that in before you need it, don't improvise it
   during an incident.

## 5. Monitoring, logging, and alerting

### 5.1 What exists today

- Uvicorn's own access/process logs (stdout) when running the web
  entry point.
- FastAPI returns HTTP 502 (with the exception's string message, not
  a stack trace) for unhandled exceptions while handling a message,
  and 404/400 for invalid session ids / unknown domains
  (`web.py`, Security_Considerations.md).
- `agents.exceptions.MaxTurnsExceeded` is caught and turned into a
  user-facing message rather than crashing the process.

### 5.2 Enterprise gap — this is the biggest operational gap in the
project today

There is **no structured logging, metrics, tracing, or alerting**
wired up:

- No request/response/latency metrics (p50/p95/p99), no per-domain or
  per-provider breakdown.
- No error-rate or cost dashboards.
- Tracing to the OpenAI Agents SDK's own trace collector is
  deliberately **disabled** (`set_tracing_disabled(True)`) for the
  privacy reason documented in Security_Considerations.md — this was
  the right security call, but it means you do not get that vendor's
  tracing as a fallback either; you must stand up your own
  observability (e.g. OpenTelemetry export, structured JSON logs) if
  you need request-level tracing in production.
- No synthetic/health-check endpoint beyond `GET /` and
  `GET /api/domains` (which are usable as a liveness check, but were
  not built as one).

**Minimum viable alerting, if deploying this beyond local use:**

| Signal | Suggested threshold | Why |
|---|---|---|
| HTTP 502 rate from `/api/sessions/*/messages` | >1% over 5 min | Upstream LLM/provider errors surface here |
| HTTP 401 rate | any sustained rate | Misconfigured/rotated API key on a client, or a probing attempt |
| HTTP 429 rate | any sustained rate | Legitimate traffic hitting the rate limit — raise the limit or investigate abuse |
| HTTP 503 from `/api/sessions` | any | Session store at `BOOKING_AGENT_MAX_SESSIONS` capacity — raise the cap or add a shared store (§6) |
| Container restart count | >3 in 15 min | Crash loop |
| `MaxTurnsExceeded` occurrences (would need adding to logs) | any sustained rate | Indicates a stuck/looping model or a prompt issue, not a crash |
| Provider auth errors | any | Expired/rotated key not updated everywhere |

`web.py` now emits one structured JSON line per HTTP request
(`audit.py`'s `log_event("http_request", ...)`, to stdout) with
`request_id`, `path`, `status_code`, and `duration_ms`, plus discrete
events (`session_created`, `session_create_rejected`,
`message_handled`, `message_failed`, `session_ended`) — this closes
the "no logging at all" gap, but there is still **no metrics
export, dashboard, or alerting wired up**: an operator must ship these
stdout JSON lines to a log aggregator and build the above thresholds
there themselves. No OpenTelemetry/Prometheus exporter is included.

## 6. Capacity, performance, and cost

- Each user message is one `Runner.run_sync` call, bounded by
  `BOOKING_AGENT_MAX_ITERATIONS` (default 8) LLM/tool round trips —
  cost and latency scale with that bound and with the chosen
  provider/model, not with this project's own code.
- The service holds one `core.agent.Agent` (and therefore one LLM-session
  context) per active session **in process memory**, bounded now by
  `session_store.py`: idle sessions are evicted after
  `BOOKING_AGENT_SESSION_TTL_SECONDS` (default 1800s) and the store
  hard-caps at `BOOKING_AGENT_MAX_SESSIONS` (default 500, returning
  HTTP 503 for new sessions once full) — this closes the "unbounded
  memory growth" gap. It does **not** make sessions durable: an evicted
  or capacity-rejected session is simply gone, same as a restart.
- `Runner.run_sync` is synchronous per request; FastAPI/Uvicorn's own
  concurrency model handles multiple simultaneous sessions, but this
  project has not been load-tested at any concurrency level.
- No horizontal-scaling guidance exists today because state is
  per-process and in-memory: running multiple replicas behind a load
  balancer would **not** work correctly as-is, since a session created
  on replica A is invisible to replica B. Before scaling out, sessions
  must move to a shared store (Redis, a database) — not yet
  implemented.

## 7. Incident response

### 7.1 Known risk surface (be aware of these before they page you)

- **CORS defaults to local-dev origins only, not `"*"`** — but it is
  still a fixed allow-list (`BOOKING_AGENT_CORS_ORIGINS`), not origin
  validation tied to auth; set it to your real frontend origin(s), not
  left unset, for anything beyond local dev.
- **Authentication is opt-in, not default-on** (`BOOKING_AGENT_API_KEYS`)
  — if unset, the web API has no authentication at all, same as
  before. It is also a single shared-secret scheme (one of N static
  keys), not per-user identity — adequate for service-to-service or a
  trusted-gateway deployment, **not** a substitute for real
  user-level auth (SSO/OAuth) if different humans need different
  permissions or an audit trail of *which person* did what. That is
  not implemented here.
- **Rate limiting is in-memory and per-process** — effective against
  a single client hammering one instance, but each replica in a
  multi-replica deployment enforces its own independent limit, not a
  combined one (§6). Not a substitute for a WAF/API-gateway-level
  limiter in front of multiple replicas.
- **No persistence** — a process restart, TTL eviction, or
  capacity-rejection loses the conversation/booking state for that
  session; there is nothing to "recover" from storage because nothing
  is stored.

### 7.2 Runbook: service is down / not responding

1. Check container/process status (`docker ps`, `docker logs
   booking-agent`).
2. If crashed: check logs for the exception; common causes are a
   missing/invalid LLM credential (`Settings.has_llm_credential`
   fails fast at `core.agent.Agent.__init__` with a clear `RuntimeError`,
   so this should be visible, not silent) or a port conflict.
3. Restart per §3.2. Remember all in-flight sessions are lost
   (§3.3) — this is expected, not a secondary failure.
4. If it recurs immediately: this is a crash loop, not a transient
   blip — do not keep restarting; capture the traceback and treat as
   a code/config defect.

### 7.3 Runbook: elevated errors from the LLM provider

1. Check whether the error is provider-side (auth error, rate limit,
   outage) vs. this project's own bug — `LitellmModel` surfaces
   provider errors distinctly (see the real auth-error text captured
   in Test_Cases_and_Results.md for what a genuine provider error
   looks like, as a reference for what "provider-side" looks like in
   logs).
2. If it's a provider outage/incident: this project has no
   automatic failover to a second provider. The fastest mitigation
   available today is **manually** changing `LLM_MODEL` to a different
   provider/model (with that provider's key already present) and
   restarting (§3.4) — there is no hot failover.
3. If it's an auth error: check key validity/rotation (§4.3) before
   assuming a code regression.

### 7.4 Runbook: a booking was made that shouldn't have been

1. Confirm via logs/conversation transcript (if captured — note
   there's no transcript persistence today, see §5.2) whether
   `confirmation_status` was actually `"approved"` before the booking
   tool ran. The code-level gate (`core.agent.Agent._wrap_tool`,
   Security_Considerations.md § Protection against prompt injection)
   is the authoritative control; if it fired correctly, the booking
   reflects a genuine user "yes," not a model error.
2. All bookings are synthetic, in-memory mock data in the current
   domains (`clinic.py`/`hotel.py`/`florist.py` mock services) — there
   is no real downstream system to undo an action in. If this project
   is later wired to a real booking/EHR/CRM backend, this section must
   be rewritten with that system's actual undo/cancellation procedure;
   it does not exist yet.

### 7.5 Runbook: suspected cost spike

1. Check the LLM provider's own usage dashboard (this project exports
   no cost metrics of its own, per §5.2).
2. Likely causes, given this project's known gaps: unbounded session
   creation (no auth/rate limit, §7.1), a stuck model triggering many
   `MaxTurnsExceeded` cycles across many messages, or a model/provider
   change to a more expensive model without the team's awareness
   (§3.4).
3. Immediate mitigation: reduce `BOOKING_AGENT_MAX_ITERATIONS`,
   restrict network access at the infrastructure layer (no in-app
   rate limiting exists to turn on), or stop the service if the spike
   is severe — there is no finer-grained kill switch today.

## 8. Change management

- No branch protection, required reviews, or CI gate currently exists
  in this repository for this code — add your organization's standard
  PR/CI gate (lint + `pytest -q`, at minimum) before treating `main`
  as a protected production branch.
- Per this project's own standing convention: no commits are made
  except on explicit request, and no branches are created unless
  asked — this playbook does not change that; it describes the
  runtime system, not this repo's commit workflow.

## 9. Enterprise readiness summary

| Capability | Status |
|---|---|
| Multi-provider LLM support, no-code-change switch | ✅ Done (LiteLLM) |
| Automated tests, deterministic guardrail coverage | ✅ Done (71 tests) |
| Containerized, reproducible build | ✅ Done (multi-stage Dockerfile) |
| Secrets via env/`.env` | ✅ Done, not integrated with an enterprise secrets manager |
| API authentication | ⚠️ Opt-in shared API-key scheme (`BOOKING_AGENT_API_KEYS`), not per-user SSO/OAuth — see §7.1 |
| Rate limiting | ⚠️ Per-process in-memory limiter (`BOOKING_AGENT_RATE_LIMIT_PER_MINUTE`) — not multi-replica aware, see §6 |
| CORS restricted by default | ✅ Done (local-dev-only default, configurable via `BOOKING_AGENT_CORS_ORIGINS`) |
| Security response headers | ✅ Done (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, basic CSP) |
| Structured JSON request/event logging | ✅ Done (`audit.py`, stdout) — ⚠️ no metrics/tracing export or alerting wired up (§5.2) |
| Session memory bounding (TTL + capacity cap) | ✅ Done (`session_store.py`) — ⚠️ still in-process only, not durable/shared |
| Liveness/health endpoint | ✅ Done (`GET /healthz`, unauthenticated by design) |
| Session persistence / horizontal scalability | ❌ Not implemented — sessions are still process-local (§6) |
| CI/CD pipeline, registry, orchestrator manifests | ❌ Not implemented (§3.2) |
| Provider failover | ❌ Manual only (§7.3) |
| Audit logging of real bookings | N/A — mock in-memory data only, no real downstream system |
| HIPAA/clinical compliance (BAA, encryption-at-rest, access controls, retention policy) | ❌ Not addressed — see §10 below; required before any real clinical deployment |

This table is the honest basis for a go/no-go decision on moving this
from a demo-grade project to a production enterprise service; treat
every ❌ row as a prerequisite, not a nice-to-have, before exposing
this beyond local/internal demo use.

## 10. Clinical-specific deployment requirements (if used for the
clinic domain with real patient data)

The clinic domain's current mock service holds **synthetic
appointment data only, in process memory** — nothing here has been
built or evaluated for real patient data. Using this with real
patients requires all of the following, none of which exists today:

- **A signed Business Associate Agreement (BAA)** with the LLM
  provider before sending any real patient information to it at all —
  not every LLM API vendor/plan offers one; confirm this before
  `LLM_MODEL` ever sees real patient text, independent of anything
  this codebase does.
- **Encryption at rest** for any persisted patient data — moot today
  since nothing is persisted (in-memory only), but mandatory the
  moment a real datastore replaces the mock service.
- **Minimum necessary / access controls per user role** — this
  project's API-key auth (§7.1) is a single shared secret, not
  per-clinician identity or role-based access; a clinical deployment
  needs real user identity and authorization, which is not
  implemented here.
- **Audit trail of who accessed/changed which patient's data, with
  retention** — `audit.py` logs operational events (session/message
  counts and status), deliberately **not** patient-identifying field
  values (see `audit.py`'s own docstring) — this is a privacy-by-design
  choice for the demo, but a real clinical system needs a
  patient-data-access audit trail, which is a different, not-yet-built
  requirement, not something this logging incidentally provides.
- **A risk assessment and sign-off from the organization's privacy/
  compliance/legal function** — a technical checklist (this document
  included) is necessary but not sufficient for clinical compliance;
  do not treat this playbook as that sign-off.

None of the above should be inferred as "mostly there" because the
rest of this playbook's enterprise hardening is real — they are a
distinct, additional bar specific to handling real patient data, and
this project has not attempted to clear it.
