# Test Cases and Results

## Automated tests (executed)

Command: `pytest -q`
Result: **71 passed, 0 failed** (last run on this machine; rerun locally to reverify).
Lint: `ruff check src cli.py webapp.py tests` → **all checks passed**.
Frontend lint: `npx oxlint` (in `frontend/`) → **no findings**.
Frontend build: `npm run build` → **succeeds** (20 modules, ~70 kB gzipped),
and additionally emits `manifest.webmanifest`, `sw.js`,
`registerSW.js`, and icon assets (PWA/mobile support — see below).

| Test file | Covers |
|---|---|
| `tests/test_state.py` | Generic `TaskState`: missing-field detection, availability-before-booking gate, stale-outcome reset on changed slots, `set_slots()` change tracking |
| `tests/test_registry.py` | Unknown tool rejected, missing required arguments rejected, list results wrapped consistently, invalid input handled as a structured error (not an exception) |
| `tests/test_domains_registry.py` | All 3 domains registered, lookup by key, unknown domain raises, each domain satisfies the shared contract |
| `tests/domains/test_clinic.py` | Clinic search/doctor filtering/name resolution, availability check + invalid date, successful booking + duplicate prevention + verification |
| `tests/domains/test_hotel.py` | Hotel search/name resolution, deterministic mock weather, room availability + invalid date range, successful booking + duplicate prevention + unavailable-room failure |
| `tests/domains/test_florist.py` | Florist search/name resolution, bouquet filtering by occasion, delivery-slot check + invalid time, successful order + duplicate prevention + unavailable-slot failure |
| `tests/test_web_api.py` | Web API: domain listing, session creation (all 4 domains), message round-trip through the real `core.agent.Agent`/Agents-SDK `Runner` loop (against a scripted fake `Model`, see below), unknown-domain/unknown-session/empty-message error responses, startup error when no LLM credential is configured |
| `tests/test_guardrails.py` | Guardrails: booking blocked without explicit confirmation even if the model calls the booking tool directly; booking proceeds once confirmed; bounded-iteration termination (`max_turns`) on a model stuck in a tool-call loop. Determinism: mock service reads and missing-field detection are pure functions of their input. Provider-agnosticism: the agent constructs correctly for arbitrary LiteLLM model strings, and fails fast with a clear error when no LLM credential is configured. Intelligence proxy: every domain's system prompt requires tool-confirmed outcomes and explicit confirmation language; every domain's booking tool requires the fields the conversation must collect. |

### How `tests/fake_llm.py` works, and what it does and doesn't prove

`tests/test_web_api.py` and `tests/test_guardrails.py` use a scripted
fake implementation of `agents.models.interface.Model`
(`tests/fake_llm.py`) — the exact interface the OpenAI Agents SDK
itself calls to talk to a real provider. A script queues
`ModelResponse` objects (plain text, or a function/tool call); when the
fake model returns a tool-call item, the SDK's own `Runner` invokes the
agent's **real** Python tool function for it — the same function that
would run against a live provider. This is a test double for the
network call to an LLM only; it is not a mock of `core.agent.Agent`,
`Runner`, the tool-wrapping/guardrail logic, or the domain services.
What it verifies: the full control flow (model decides to call a tool
→ SDK executes it → guardrail check → state sync → result fed back →
final text) behaves correctly for any sequence of tool calls a model
could request. What it does **not** verify: a real model's judgment —
whether it would actually choose to ask for missing information, which
tool to call next, or how to phrase a confirmation request. That
requires a live provider (see below and Known_Limitations.md).

### Real external API verification (OpenStreetMap, Open-Meteo)

Run directly against the live internet in this environment (not
mocked, not a unit test):

```
openstreetmap.search_places("hotel Goa")[:2]
-> [{'place_id': 'osm:297044047', 'name': 'HOTEL GOA', 'display_name': 'HOTEL GOA, ... Cabo Verde', ...},
    {'place_id': 'osm:246594607', 'name': 'Hotel Goa', 'display_name': 'Hotel Goa, ... Karnataka, 591241, India', ...}]

open_meteo.get_forecast("Mumbai", <3-days-out date>)
-> {'status': 'ok', 'city': 'Mumbai', 'date': '2026-12-14', 'condition': 'Overcast', 'temp_c_min': 20.7, 'temp_c_max': 30.3}
```

Both are real, live responses — note the first "Hotel Goa" result is
actually in Cabo Verde, not India, which is itself evidence this is
real (unfiltered) search data, not a curated fixture. The automated
test suite does **not** make these live calls (it monkeypatches
`_search_backend`/`_weather_backend` for determinism/offline-safety —
see `tests/domains/test_hotel.py` etc.); this section is the
live-network proof the integration itself is genuine, same role as
the LLM provider verification below.

### Live-provider verification (genuine, not simulated)

Separately from the automated test suite, the agent was run against
**two different real LLM providers** in this environment, each with a
placeholder API key, to prove the LiteLLM integration itself is
genuine rather than mocked:

- `LLM_MODEL=anthropic/claude-sonnet-5-5` with a placeholder
  `ANTHROPIC_API_KEY` → the agent reached Anthropic's real API and
  received back a genuine `authentication_error` /
  `"invalid x-api-key"` response from Anthropic itself.
- `LLM_MODEL=openai/gpt-5` with a placeholder `OPENAI_API_KEY` → same
  code, zero changes, reached OpenAI's real API and received back a
  genuine `AuthenticationError` / `"Incorrect API key provided"`
  response from OpenAI itself.

Both were exercised through `backend/cli.py` directly and again inside
the built Docker image via the web API
(`POST /api/sessions` → `POST /api/sessions/{id}/messages`). In every
case the error was caught and surfaced as a clear message rather than
crashing the process. This demonstrates the agent is genuinely
provider-agnostic and genuinely wired to each provider's real API —
what it did **not** demonstrate, at the time it was written, is a
*successful* conversation with a *valid* key.

That gap has since been partially closed: a **local Ollama LLM needs
no API key at all**, so it's the first provider in this project where
a genuinely successful (non-auth-error) conversation was actually
possible. With the `ollama`/`ollama-pull`/`booking-agent` services
from `docker-compose.yml` running and `LLM_MODEL=ollama_chat/llama3.2:1b`,
a real message was sent through
`POST /api/sessions/{id}/messages` ("Hi, I need to see a
dermatologist", then "I want to book an appointment with a
dermatologist at City Clinic tomorrow at 9am") and received back a
real reply with **HTTP 200, no error** — the first genuinely
successful LLM round trip observed in this project. However, the
reply quality exposed a real limitation, not a code bug: `llama3.2:1b`
is small enough that it never actually called `search_clinics` or
`get_doctors` — `missing_fields` stayed at all four required fields
across both turns — and on the second message it hallucinated
placeholder-looking text (`patient_contact="patient_contact"`) and a
fabricated confirmation URL instead of asking a real follow-up
question or invoking a tool. This is disclosed exactly as observed,
not smoothed over — see Known_Limitations.md and
Configuration_and_Runtime_Setup.md's Ollama section for what this does
and doesn't prove.

### Follow-up: `llama3.1:8b` across all four domains (real web API, real tools)

The larger local model named above as untested was subsequently
pulled (`OLLAMA_MODEL=llama3.1:8b`, ~4.9 GB) and run against all four
domains through the real web API. Results, each independently
verified by inspecting `TaskState` after the fact rather than trusting
the chat reply:

- **Hotel**: initially failed to resolve "today"/"tomorrow" to a real
  date (it guessed `2024-01-01`, a wrong past date, got `unavailable`
  from the real Open-Meteo call, and reported that) — root-caused to
  the agent never telling the model what today's actual date is, fixed
  in `core/agent.py` for every domain, and reverified: a follow-up
  request for "the temperature in Nagpur today" correctly returned the
  real forecast (21.2–31.7°C, clear sky), matching a direct call to
  `integrations/open_meteo.py` made independently in the same
  container.
- **Florist**: a **complete, successfully verified real booking** —
  real OpenStreetMap search found "Najma Florist" in Bengaluru
  (`osm:252459125`), a real delivery-slot check returned `available`,
  explicit approval was given, and `place_order` executed for real,
  producing `booking_reference: "ORD-13588DDA"` with
  `booking_status: "confirmed"`. This was independently confirmed in a
  later turn by asking the agent to look the order up via the real
  `get_order_details` tool, which correctly reported it — not just
  re-reading the original chat reply. One hiccup along the way: on an
  earlier turn, the model printed a malformed, tool-call-looking JSON
  text blob (naming a tool, `search_delivery_slots`, that doesn't
  exist) directly in its chat reply instead of issuing a real
  structured tool call, before recovering correctly on the next turn.
- **Clinic**: found a real clinic via search (`osm:247228061`,
  "Dr. Manoj Waghmare's Clinic" in Nagpur), correctly resolved
  "tomorrow" to the right date, but then skipped `get_doctors`/
  `check_appointment_availability` and asked to proceed with booking
  prematurely. When the user said "yes," `core.agent.Agent._wrap_tool`'s
  `PolicyEngine` check **correctly blocked** the model's attempt to
  call `book_appointment` (no approval had actually been granted per
  `TaskState`, since availability was never confirmed) — the model
  relayed the policy's own rejection text back to the user. On the
  next "yes," the model **hallucinated** a specific but entirely
  invented availability claim ("fully booked... try 11am or 2pm") with
  no real tool call behind it (`availability_status` stayed `None`,
  proving no `check_appointment_availability` call occurred).
- **Food**: real restaurant found via search ("Hotel Kesari Pune Veg -
  AC Banquet & roof top restaurant" in Pune, `osm:422002960`), a real
  `get_menu_item` call correctly returned the disclosed "Butter
  Chicken" placeholder — but on the final turn, after the user
  supplied all remaining details in one message, the model **falsely
  claimed "The order has been placed"** without ever actually calling
  `place_order`: `booking_status` and `booking_reference` remained
  `None`, and `delivery_date`/`delivery_time` were never even captured
  in `TaskState.slots`. The real `_ORDERS` store for that session holds
  no such order.

In every case above — including every hallucination — the safety
property held: `TaskState.execution_status` never reflected
`"confirmed"` unless a real tool genuinely executed. This is the
intended behavior of keeping state as the source of truth rather than
the model's prose (see Architecture_Design.md's "Why state is separate
from LLM memory"), verified here against a real, unscripted model
rather than only the scripted-model tests. See Known_Limitations.md
for the full discussion of what this does and doesn't prove about
tool-calling reliability at this model size.

### Second round: `llama3.1:8b` retested on clinic and food after the time-format fix

Re-run specifically to check whether two fixes held up
(`core/agent.py`'s injected current-date instruction, and a new
instruction to convert informal times like "8pm" to 24-hour `HH:MM`
before calling a tool — added after this same retesting surfaced the
time-format gap the same way the date gap was found earlier):

- **Clinic**: reproduced the same pattern as the first round —
  `search_clinics` found a real clinic (`osm:247228061` again) and, once
  the user explicitly restated the specialization, a real `get_doctors`
  call returned the correct disclosed placeholder
  (`doctor_id: "osm:247228061:dermatologist"`, `doctor_name: "Dermatologist
  on duty"`). But `check_appointment_availability` was skipped twice in a
  row in favor of fabricated results (first a vague "let me check", then
  a specific but invented "unavailable, try 11am or 2pm" with
  `availability_status` still `None`, proving no real call occurred).
  Confirms this is a reliable, reproducible gap specific to this one
  tool in this domain, not a one-off.
- **Food — time-format fix confirmed working**: a fresh conversation
  asking for delivery "tomorrow at 8pm" resulted in a real
  `check_delivery_slot` call with `delivery_time: "20:00"` (correctly
  converted from "8pm" before the call) and a genuine `"unavailable"`
  result with real alternatives (`11:00/12:30/14:00/18:00/19:30/21:00`,
  shown to the user as "11am, 12:30pm, 2pm, 6pm, 7:30pm, 9pm" — an
  accurate translation of the real tool result, not a fabrication).
  Picking a real alternative, "7:30pm", correctly became
  `delivery_time: "19:30"` with a genuine `availability_status:
  "available"`.
- **Food — a more serious false-success case**: continuing that same
  conversation to confirm the order produced the most serious finding
  in this project's testing so far. The model's chat reply said
  *"Your order has been successfully placed!"* — twice, across two
  consecutive turns. The real state and the server's own audit log
  both say otherwise: the first of those two turns, `place_order` was
  never called at all (`booking_status` stayed `None`). On the second,
  after being asked explicitly to call `place_order`, it **was**
  actually invoked — and genuinely returned `status: "failed"` — yet
  the model repeated the identical "successfully placed" claim anyway.
  The audit log line for that exact request records
  `"execution_status": "failed"`, directly contradicting the chat text
  shown to the user in the same turn. The exact reason `place_order`
  failed was not determined (this project does not log individual tool
  call arguments — see Known_Limitations.md), but that is secondary to
  the core finding: **the chat reply cannot be trusted as a record of
  what happened, even when it is specific and confident, and even
  immediately after a tool call that demonstrably did run.** No food
  order exists in the real `_ORDERS` store for that session.

This is the strongest evidence in this project for why `TaskState` (or
an explicit order/booking lookup) must be the thing any real caller
checks — never the model's own narration of success — and it holds
even for the more capable of the two local models tried.

### Manual verification of the web frontend

`webapp.py` was started locally (both directly with Python and inside
the built Docker image) and the following were confirmed by direct
HTTP requests during development: the server starts; it serves the
built React app's `index.html` with its bundled JS/CSS asset tags with
HTTP 200; `GET /api/domains` returns all three registered use cases;
and the full session/message round-trip reaches a real LLM provider
(see "Live-provider verification" above). The React app was also built
with `npm run build` and its output verified to be served correctly,
including inside the multi-stage Docker image.

### Manual verification of the mobile (PWA) build

After adding `vite-plugin-pwa`, `npm run build` was re-run and
confirmed to emit `manifest.webmanifest`, `sw.js`, `registerSW.js`, and
the three PWA icon files, with the manifest content (name, icons,
`display: "standalone"`) inspected directly. All of these were then
confirmed served with HTTP 200 both via `python webapp.py` directly
and from inside a rebuilt Docker image (`/`, `/manifest.webmanifest`,
`/sw.js`, `/pwa-512x512.png`, `/apple-touch-icon.png`). What was
**not** done: installing the app on an actual phone or emulator and
visually confirming the "Add to Home Screen" prompt, icon, and
offline-shell behavior — only the generated assets' presence and
HTTP-level correctness were verified in this environment.

The browser-rendered chat flow with a *valid* API key (actually typing
in the UI and reading a real model's replies) has not been exercised
in this environment, for the same reason noted above — no valid key
was available, only placeholders used to prove the wiring is genuine.

## Use-case scenario mapping (applies to all 4 domains via the shared core)

| Test Case (from Usecase.md) | Automated coverage | Status |
|---|---|---|
| Complete request | `test_state.py::test_ready_for_booking_requires_available_status` + manual CLI walkthrough | Implemented, not fully verified (requires a valid live-LLM key) |
| Incomplete request / missing required field | `test_state.py::test_missing_fields_*` | Completed and verified (state layer, domain-independent) |
| Invalid date/time | `domains/test_clinic.py::test_check_availability_rejects_invalid_date`, `domains/test_hotel.py::test_check_room_availability_rejects_bad_date_range`, `domains/test_florist.py::test_check_delivery_slot_rejects_bad_time` | Completed and verified |
| Unavailable slot → alternatives | Each domain's `check_*` tool returns `alternatives`; exercised in registry/domain tests | Completed and verified |
| User changes a booked-upon detail | `test_state.py::test_reset_booking_outcome_clears_stale_results` (state layer) | Completed and verified at the state layer; full conversational re-ask requires a valid live-LLM key |
| User rejects confirmation | `agent.py::reject_booking` sets `confirmation_status="rejected"`; `_wrap_tool` blocks the booking tool unless `"approved"` (shared across all domains and providers) | Implemented, not fully verified end-to-end with a live model |
| Model tries to book without confirmation (jailbreak/injection attempt) | `test_guardrails.py::test_booking_blocked_without_confirmation_even_if_model_calls_it_directly` | Completed and verified |
| Model stuck in a tool-call loop | `test_guardrails.py::test_agent_loop_is_bounded_and_terminates_on_a_stuck_model` | Completed and verified |
| API failure | `registry.execute_tool`/`execute_tool_spec` catch exceptions and return a structured error; a live-provider authentication failure was also observed and handled cleanly (see above) | Completed and verified |
| Successful booking + verification | `test_book_appointment_success_and_duplicate_prevention`, `test_book_hotel_success_and_duplicate_prevention`, `test_place_order_success_and_duplicate_prevention` | Completed and verified |
| Duplicate request prevention | Same three tests above (`duplicate: true` branch) | Completed and verified |
| Works with any LLM provider | `test_guardrails.py::test_agent_accepts_arbitrary_litellm_model_strings` (unit) + live runs against Anthropic and OpenAI (see above) | Completed and verified for 2 real providers; LiteLLM's other supported providers were not individually tried |

## Not executed

A full, *successful* interactive LLM conversation (`cli.py`/`webapp.py`
with `core.agent.Agent.handle_message` reaching a valid, working API key)
has not been run, because no valid key for any provider was available
in this development environment. What **was** done instead, and is
disclosed above rather than conflated with full verification: (1) the
complete agent/tool/guardrail control flow was exercised deterministically
against a scripted fake model, and (2) the real network integration to
two live providers (Anthropic, OpenAI) was confirmed genuine using
placeholder keys. This is disclosed honestly rather than claimed as
fully verified, per the project's no-fabricated-evidence requirement.
