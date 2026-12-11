# Architecture Design

## Overview

A **general-purpose, domain-independent Agentic AI system**. The core
(`backend/src/booking_agent/core/`) contains no business-domain
assumptions at all — it only knows about generic `TaskState`,
`ToolDefinition`s, and a `PolicyEngine`. Clinic, hotel, florist, and
food (`backend/src/booking_agent/domains/`) are *configurations* of
that core, not four separate agent implementations. Adding the 4th
domain (food) required a new domain module plus one line in
`domains/__init__.py` — zero changes to `core/agent.py`,
`core/tool_registry.py`, `core/policy.py`, or `core/context.py`. That
is the architecture's central claim, and it is demonstrated, not just
asserted: food was added after the core was already built and
tested, as proof.

No multi-agent orchestration is used — these use cases (collect
details, check availability, confirm, execute, verify) do not justify
that complexity; a single core agent with a generic tool-execution
loop is the simplest architecture that satisfies the requirements.

```
User Input
   -> LLM Intelligence Layer (OpenAI Agents SDK Runner, via LiteLLM -> any provider)
   -> Core Agent reasoning/planning (domain system prompt + tool selection)
   -> Context Manager (TaskState.missing_fields — never the LLM's free text)
   -> Tool Registry (model selects a ToolDefinition from the active domain)
   -> Policy Engine (requires_approval check, before execution)
   -> Tool Execution (domain's service, with real timeout/retry — tool_registry.py)
   -> Result Validation (execute_tool_definition's structured result contract)
   -> Context update (domain.apply_tool_result)
   -> Final Response (model's natural-language reply, in the user's language)
```

## Layered components (per the assignment's domain-independence table)

| Layer | File | Responsibility |
|---|---|---|
| Configuration | `backend/src/booking_agent/config.py` | Loads the LiteLLM model string, LLM credential(s), iteration limit, active domain, and all production-hardening settings from environment |
| Context Manager | `backend/src/booking_agent/core/context.py` | `TaskState`: generic, domain-independent source of truth for task progress (slots, availability, execution, approval) |
| Tool Registry + Execution | `backend/src/booking_agent/core/tool_registry.py` | `ToolDefinition` (name, schemas, permissions, `requires_approval`, timeout, retries, side-effect classification) and a validating dispatcher that enforces real timeouts and retries (`execute_tool_definition`/`execute_tool`) |
| Policy Engine | `backend/src/booking_agent/core/policy.py` | `PolicyEngine.evaluate_tool_call`: generic approval/guardrail check, driven entirely by `ToolDefinition.requires_approval` metadata — knows nothing about which domain or tool it is evaluating |
| Core Agent | `backend/src/booking_agent/core/agent.py` | Builds an OpenAI Agents SDK `Agent` per conversation (via `LitellmModel`, so any LiteLLM-supported provider works unchanged), wraps each domain tool through the Policy Engine + Tool Registry, drives the SDK's `Runner`, and injects the multilingual-response instruction |
| Domain Configuration contract | `backend/src/booking_agent/domains/base.py` | `DomainConfig` dataclass: required slots, `ToolDefinition`s, system prompt, `apply_tool_result` callback — the *only* thing a new domain needs to supply |
| Clinic domain | `backend/src/booking_agent/domains/clinic.py` | Interactive Clinic Appointment Agent (+ optional real Calendly integration, see below) |
| Hotel domain | `backend/src/booking_agent/domains/hotel.py` | Weather-Based Hotel Booking Agent |
| Florist domain | `backend/src/booking_agent/domains/florist.py` | Florist Order Booking Agent |
| Food domain | `backend/src/booking_agent/domains/food.py` | Food Order Booking Agent — added after the core was built, to demonstrate domain independence |
| Integration Layer | `backend/src/booking_agent/integrations/calendly.py` | Real, live external API calls (Calendly v2) — distinct from every domain's mock in-memory service |
| CLI | `backend/cli.py` | Terminal runtime entry point; `--domain` selects the use case from whatever `domains.DOMAINS` currently registers |
| Web backend | `backend/src/booking_agent/web.py` | FastAPI app exposing `core.agent.Agent` over HTTP; serves the built React frontend |
| Web frontend | `frontend/` | React + Vite chat UI with a domain picker, voice I/O, and a live view of task state; builds to `web/dist/` |
| Web entry point | `backend/webapp.py` | Runs the FastAPI app with uvicorn |

## Why this split satisfies "domain-independent, not tool-independent"

A general-purpose agent still needs a defined tool set, permission
boundaries, and domain-specific business rules — the goal is only to
avoid embedding *those* directly in the core's orchestration logic.
Concretely:

- The core (`core/agent.py`) never contains a domain's tool names,
  required fields, or business rules — it only calls generic
  interfaces (`ToolDefinition.handler`, `domain.apply_tool_result`,
  `PolicyEngine.evaluate_tool_call`).
- Approval requirements live on the tool itself
  (`ToolDefinition.requires_approval=True` on `book_appointment`,
  `book_hotel`, `place_order`, `create_order`), not as a
  domain-level special case the core has to know the name of — this
  replaced an earlier design where the core checked
  `tool.name == domain.consequential_tool_name` by string comparison.
- Timeouts, retries, and side-effect classification
  (`timeout_seconds`, `max_retries`, `side_effect` on
  `ToolDefinition`) are generic mechanisms in `tool_registry.py`,
  exercised for real (see `tests/test_tool_registry.py`'s flaky-handler
  and slow-handler tests) — not domain-specific code paths.

## Integration Layer: what's real, what's a disclosed simulation, and why

Every hardcoded demonstration catalog (fictional clinics, doctors,
hotels, bouquets, products) has been removed. What each domain's tools
now do:

| Capability | Source | Free/keyless? |
|---|---|---|
| Find a real clinic/hotel/florist | `integrations/openstreetmap.py` (Nominatim) | Yes, no key |
| Hotel weather forecast | `integrations/open_meteo.py` | Yes, no key |
| Clinic Calendly scheduling links (optional) | `integrations/calendly.py` | Needs `CALENDLY_API_KEY` |
| General web search (optional, every domain) | `integrations/google_search.py` | Needs free-tier key (100/day) |
| Doctor roster, bouquet catalog, product inventory, room availability, appointment/delivery slots, placing the actual booking/order | **No free API exists for any of these** — disclosed, rule-based simulation | N/A |

The distinction that matters: a *place* (a real clinic, hotel, or
florist) is genuinely real, found by live search. A *doctor* or
*bouquet*, if asked for, is returned as one generic, disclosed role
placeholder for exactly what the user asked (e.g. `"Dermatologist on
duty"`, `"Birthday Bouquet"`) — never an invented proper name, never a
fabricated price — because no public API anywhere exposes a specific
business's real roster or catalog. Appointment/delivery slots, room
types, and stock levels are generated procedurally (e.g. standard
business hours), not read from a fixed list of fictional entries, and
the booking/order action itself is a disclosed simulation layered on
top of the real place — no free API lets an arbitrary third party
create a real booking at a business that hasn't integrated with it
(Calendly, for the clinic domain, is the one real exception, and only
for clinics that actually use Calendly).

Retail has no "place" to search (products aren't locations), so its
`search_products` uses the same optional Google Custom Search
integration as the shared `web_search` tool
(`domains/common_tools.py`) — unconfigured, it returns an empty list,
never a fabricated catalog.

All of this was verified live against the real APIs in this
environment (not just unit-tested): a real OpenStreetMap search for
"hotel Goa" returned real place names/coordinates, and a real
Open-Meteo call returned a real multi-day-out forecast for Mumbai —
see Test_Cases_and_Results.md.

## Web frontend architecture

The browser UI is a thin client over the same `core.agent.Agent`/
`DomainConfig` core used by the CLI — it adds no business logic of its
own. It is a **React + Vite** single-page app (`frontend/`) talking to
the FastAPI backend over JSON, with voice input/output (Web Speech
API) layered on top of the same chat flow:

```
Browser (frontend/src/App.jsx, React components)
   -> POST /api/sessions {domain}         creates one Agent, keyed by a session id
   -> POST /api/sessions/{id}/messages    -> Agent.handle_message() -> reply + TaskState snapshot
   -> GET  /api/domains                   lists the 4 use cases for the picker
   -> GET  /healthz                       liveness probe (unauthenticated)
```

`frontend/src/api.js` is the only module that calls the network; the
presentational components (`DomainPicker`, `ChatPanel`, `StatePanel`)
and `App.jsx` hold UI state only (messages, selected domain, the last
task-state snapshot, voice language) — no business logic is duplicated
on the client. `npm run build` outputs to `web/dist/` (configured in
`frontend/vite.config.js`), which `web.py` mounts as static files when
present; in development, `npm run dev`'s Vite server instead proxies
`/api/*` to the FastAPI backend on port 8000, so the same relative
`fetch("/api/...")` calls work unchanged in both modes.

Sessions live in a TTL/capacity-bounded in-memory store
(`session_store.py`), one process-local agent instance per browser
tab — there is no persistence or multi-process session sharing (see
Operational_Playbook.md for what that means operationally). The
external API's `StateSnapshot` field names
(`booking_status`/`booking_reference`/`confirmation_status`) are kept
stable for frontend compatibility even though the internal `TaskState`
now uses generic names (`execution_status`/`execution_reference`/
`approval_status`) — `web.py`'s `_state_snapshot` maps between them.

## LLM-free mode (`core/rule_based_agent.py`)

For testing or deployment with zero LLM cost and zero API key, every
domain that declares `DomainConfig.rule_based_fields` can be driven by
`RuleBasedAgent` instead of the LLM-backed `core.agent.Agent` — run
`python cli.py --domain <key> --no-llm`. It reuses the identical
`ToolDefinition`s, `PolicyEngine`, and mock/real services as the
LLM-backed agent (including the approval guardrail, timeouts, and
retries) — only the "what do I ask or do next?" decision stops being
made by a model and becomes a fixed, linear question-by-question
wizard (`RuleField`s: a prompt plus an optional `resolver` that maps a
raw text answer to one or more slot values via a substring match
against the domain's own mock catalog — no NLU).

What this genuinely trades away, by design, not by accident:

- **No free-text understanding**: it cannot parse "I need a
  dermatologist next Tuesday afternoon" into separate fields — each
  question expects one focused answer.
- **No flexible phrasing or multilingual replies** — prompts are
  fixed English strings; `_MULTILINGUAL_INSTRUCTION` only applies to
  the LLM-backed path.
- **No reasoning about what's missing** — fields are asked in a fixed
  order, not based on what the user already said earlier.
- The approval guardrail, however, is identically strict: it is
  `PolicyEngine.evaluate_tool_call` (driven by
  `ToolDefinition.requires_approval`) that blocks the consequential
  tool, exactly as it does for the LLM-backed agent — this mode does
  not weaken that check in any way (see
  `tests/test_rule_based_agent.py`'s guardrail test).

This is a genuine testing/demo tool, not a toy: `tests/test_rule_based_agent.py`
drives the real `RuleBasedAgent`/`PolicyEngine`/`tool_registry` code
path end-to-end for all four domains, with no mocking beyond what the
domain's own services already are.

## Terminal, web, and mobile execution

The same agent core is reachable from three runtimes:

- **Terminal**: `backend/cli.py`, a REPL talking to `core.agent.Agent` in-process.
- **Web**: `backend/webapp.py` serves the FastAPI backend and (once
  built) the React frontend from one process/port (also runnable via
  `docker compose up`, one container for both).
- **Mobile**: the same React frontend, installable as a Progressive
  Web App (`vite-plugin-pwa`: manifest, service worker, icons) with a
  responsive layout — see Known_Limitations.md for what was and
  wasn't verified about this (HTTP-level asset checks were done; an
  actual on-device install was not).

## Why one generic core instead of four (or more) separate agents

The four use cases share an identical shape: collect a small set of
required details, look up a provider/catalog, check availability or
stock, confirm with the user, execute a consequential tool, verify the
result. Only the vocabulary and the concrete tool implementations
differ. Expressing that shared shape once (`core.agent.Agent`,
`TaskState`, `ToolDefinition`/`execute_tool`, `PolicyEngine`) and
plugging in a `DomainConfig` per use case avoids duplicating the
conversation loop, the approval guardrail, and the bounded-execution
logic across domains — and, per the acceptance criterion "different
domain: work using available tools and configuration without core code
changes," this is demonstrated by food's addition, not just claimed.

## Why state is separate from LLM memory

Per the requirement ("do not rely exclusively on the LLM's
conversational history for critical information"), all
task-critical fields live in `TaskState.slots` plus
`availability_status`/`execution_status`/`execution_reference`/
`approval_status`, updated only from verified tool results via the
active domain's `apply_tool_result` callback — never parsed from the
model's free text. This means:

- The model can be asked to re-derive missing fields at any time by
  inspecting `TaskState.missing_fields()`.
- A task cannot be marked "confirmed" unless the domain's tool
  actually returned that status.
- A consequential tool's execution is blocked in code
  (`PolicyEngine.evaluate_tool_call`, called from
  `core.agent.Agent._wrap_tool`) unless `state.approval_status ==
  "approved"`, regardless of what the model requests — this is the
  human-in-the-loop guardrail and also a prompt-injection mitigation
  (see Security_Considerations.md). It applies identically to every
  domain and every LLM provider, because it is implemented once in the
  domain-independent core, driven by `ToolDefinition.requires_approval`
  metadata rather than any per-domain special case.

## Data flow for one task (any domain, any provider)

1. User sends a message -> `core.agent.Agent.handle_message`.
2. A lightweight yes/no heuristic (multilingual — see
   Security_Considerations.md) checks whether this turn is the user's
   approval of an already-pending, available task.
3. The message is appended to the running conversation
   (`self._input_items`) and passed to `agents.Runner.run_sync` along
   with the active domain's current instructions (system prompt +
   multilingual instruction + `TaskState`) and its tools — each tool a
   real Python function the SDK calls directly when the model selects
   it, autogenerating the tool's JSON schema from that function's type
   hints.
4. `Runner` drives its own internal loop: it calls the configured
   `LitellmModel` (which calls whichever real provider `LLM_MODEL`
   names), and for every tool call the model requests, it invokes that
   tool's wrapped Python function directly (see "Why state is separate
   from LLM memory" above for the guardrail enforced there), feeding
   the result back to the model — bounded by `max_turns` from
   `BOOKING_AGENT_MAX_ITERATIONS`, so a model stuck in a tool-call loop
   cannot hang the conversation (`agents.exceptions.MaxTurnsExceeded`
   is caught and turned into a clear message to the user).
5. Each tool call is policy-checked (`PolicyEngine`) then executed
   with a real timeout/retry (`tool_registry.execute_tool_definition`);
   results are synced back into `TaskState` via
   `domain.apply_tool_result`.
6. `Runner` returns the final natural-language response
   (`result.final_output`) once the model stops requesting tools; the
   full turn (including every tool call/result) is folded back into
   `self._input_items` via `result.to_input_list()` for the next turn.
