# Clinic Appointment Agent

An AI assistant that books, reschedules and cancels clinic appointments through natural
conversation. It is built on **Claude (claude-opus-5-5) via the official Anthropic Python SDK**,
with every rule that matters enforced in deterministic code rather than left to the model.

## Quick start

```bash
./setup.sh                                   # venv, dependencies, .env, database, tests
.venv/bin/python main.py --web --mock        # web UI at http://localhost:8000, no API key needed
```

With Claude (sign in with `ant auth login`, or set `ANTHROPIC_API_KEY` in `.env`):

```bash
.venv/bin/python main.py --web               # web UI at http://localhost:8000
.venv/bin/python main.py                     # terminal chat
```

### Mock mode

`--mock` (or `AGENT_MOCK=true` in `.env`) swaps Claude for a scripted, keyword-based stand-in
(`clinic_agent/mock_client.py`). It makes no API calls and needs no key. Everything after the
model is real: the tools, booking rules, confirmations, SQLite database and audit log. Use it
for demos, UI work and tests. Mock mode understands only simple phrasing (for example "skin
doctor tomorrow afternoon", "2", "new, Full Name, phone, date of birth", "cancel 3",
"reschedule 3 to 2027-01-12 10:30").

### Web UI

`--web` serves a local page at `http://localhost:8000` (change it with `--port`, or with
`WEB_HOST`/`WEB_PORT`). The page has:

- **Chat** with suggestion chips, and emergency notices highlighted.
- **Approval cards.** Every registration, booking, reschedule or cancellation shows its exact
  details with *Confirm* and *Decline* buttons. Nothing is saved until the patient confirms.
- **Agent activity panel.** Each step of each turn, tagged by layer: guardrail checks
  (deterministic), model decisions (intelligence), and tool calls, results and approvals
  (execution). Personal details are masked in the panel.

It uses only the Python standard library. It listens on 127.0.0.1 and **has no login**, so do
not expose it to a network as it is.

`.venv/`, `data/clinic.db`, `logs/audit.log` and `.env` all live inside this folder.

### Example conversation

```
You: I need to see a skin doctor next week, afternoon if possible
Assistant: Dr. Meera Iyer (Dermatology) has these openings: Tuesday 15:00, 15:30 ...
You: Tuesday 15:30. I'm new here — Asha Kumar, +91 98765 43210, born 17 May 1990
  ┌─ Please confirm: Register new patient ...   Confirm? (yes/no): yes
  ┌─ Please confirm: Book appointment ...       Confirm? (yes/no): yes
Assistant: You're booked! Appointment #1 with Dr. Meera Iyer on Tuesday ...
```

## Architecture

```
main.py                  Entry point: terminal chat, --web, --mock
clinic_agent/
  agent.py               Agent loop: Claude + tools, bounded steps, rollback, guardrail hooks
  tools.py               Tool schemas (strict JSON) + dispatcher + confirmation gate
  services.py            Business rules: slots, hours, notice, horizon, ownership
  db.py                  SQLite schema, seed doctors/schedules, DB-level constraints
  safety.py              Guardrails: sanitising, rate guard, emergency, injection flag, claim check
  prompts.py             System prompt (cached) + per-session context
  mock_client.py         Offline scripted stand-in for Claude (--mock)
  web.py, web_ui.html    Local web UI: chat, approval cards, agent activity panel
  audit.py               JSON-lines audit log without patient health information
  config.py              All settings, overridable via .env
tests/                   163 tests in three layers; no API key or network needed
```

### Three layers

| Layer | What it does | Where | Can the model override it? |
|---|---|---|---|
| **1. Deterministic** | Guardrails and business rules: input sanitising, rate guard, emergency screen, prompt-injection flag, identity gate, booking rules, DB constraints, the check on unbacked success claims | `safety.py`, `services.py`, `db.py`, `tools.py` | No |
| **2. Intelligence** | Understands the patient, picks the next tool, writes the reply | `agent.py` + Claude (or `mock_client.py`), `prompts.py` | — |
| **3. Execution** | Runs the tools, asks the patient to approve every change, writes to the database in transactions | `tools.py`, `services.py`, `web.py` / `main.py` | No: needs the patient's yes |

**Flow for each message:** sanitise input → emergency screen → Claude decides which tool
to call → `ToolBox` validates the request and asks the patient to confirm any change →
`ClinicService` enforces the rules and writes to SQLite → Claude replies.

**Why one agent with tools, not several agents:** scheduling is a single, well-bounded
domain with ten tools. One agent gives lower latency, lower cost, and one place to enforce
safety. Several agents add hand-off latency and new failure modes without improving bookings.
The service layer has no LLM code, so the same tools can be exposed to LangGraph, the OpenAI
Agents SDK, Google ADK and others, or served over MCP, if needed.

### Tools

| Tool | Purpose | Requires identity | Patient confirmation |
|---|---|---|---|
| get_clinic_info | Address, phone, specialties, rules | – | – |
| list_doctors | Doctors, specialty, weekly hours | – | – |
| find_available_slots | Open slots by specialty/doctor/date range | – | – |
| verify_patient | Phone + DOB check (3 attempts, then locked) | – | – |
| register_patient | New patient record | – | ✅ |
| book_appointment | Book a slot | ✅ | ✅ |
| list_my_appointments | Upcoming appointments | ✅ | – |
| reschedule_appointment | Move to a new time, same doctor | ✅ | ✅ |
| cancel_appointment | Cancel | ✅ | ✅ |
| request_human_callback | Hand-off to staff | – | – |

## Security & safety design

- **The model cannot bypass the rules.** Working hours, minimum notice, booking horizon,
  slot alignment, the per-patient appointment cap and ownership checks are all in
  `services.py`. Double-booking is also blocked by **unique database indexes**, which
  covers race conditions.
- **Identity is held by the server.** The verified patient ID lives in `SessionState`. No tool
  accepts a `patient_id` from the model, so a prompt injection cannot act on another
  patient's record.
- **Human-in-the-loop writes.** Each registration, booking, reschedule or cancellation is
  validated first. The patient then sees the exact details and must type `yes` before
  anything is saved.
- **Brute-force and enumeration protection.** Verification attempts are limited per
  session, and errors are generic: a failed check never reveals whether a phone number exists,
  and the same message covers "not found" and "not yours".
- **Strict tool schemas** (`strict: true`, `additionalProperties: false`) plus server-side
  validation of every field: phone, dates, name, email and text lengths. Control characters are
  stripped. All SQL is parameterised.
- **Prompt-injection hygiene.** The system prompt treats tool results and stored text as data.
  Internal errors are logged and never returned to the model or the patient.
- **Rate guard.** Each conversation is limited to 10 messages per minute and 60 in total. Blocked
  messages never reach the model, so abuse costs nothing.
- **Prompt-injection flag.** Phrases such as "ignore previous instructions" are flagged in the
  audit log and the activity panel. They are not blocked, because the tools already refuse
  anything the rules don't allow.
- **Output check.** If a reply claims a booking, cancellation or reschedule that no tool saved
  in that turn, a correction is appended and the event is audited. If a change was saved and
  the model then failed, the patient is told the change was saved.
- **Emergency screen.** A deterministic regex screen adds emergency instructions to the reply
  (call `EMERGENCY_NUMBER`), whatever the model says. The model is also told not to give
  medical advice.
- **Privacy.** The audit log records events, tools, record IDs and token usage, but never names,
  phone numbers, birth dates or visit reasons. `.env`, the database and the logs are created
  with `0600` permissions and are git-ignored.
- **Resilience.** The SDK retries automatically (max 3), each turn has a step cap, and a failed
  turn is rolled back so the conversation stays valid. Server-side refusal fallback is on.

## Configuration

All settings are in `.env` (see `.env.example`). The ones you're most likely to change are
`ANTHROPIC_API_KEY`, `CLINIC_*`, `AGENT_MODEL` and `AGENT_EFFORT`. Booking rules (slot length,
notice, horizon, caps) are in `clinic_agent/config.py`. Doctors and schedules are seeded in
`clinic_agent/db.py`; edit the seed, or the `doctors`, `doctor_schedules` and `doctor_time_off`
tables directly.

## Testing

```bash
.venv/bin/python -m pytest -q
```

The tests are grouped by layer and cover the normal path, user errors and failure paths:

| File | Layer | Tests | Covers |
|---|---|---|---|
| `test_layer1_deterministic.py` | 1 | 68 | Sanitising, empty or oversized input, rate guard, emergency and injection screens, unbacked-claim check, invalid phone, date, name, email or reason, every booking rule, search limits, reschedule/cancel misuse, no data leaks on duplicates |
| `test_layer2_intelligence.py` | 2 | 48 | API errors (429, 5xx, 400, connection, bad key, unknown model), refusal, `max_tokens`, runaway loops, hallucinated tools, bad tool arguments, a change saved before a failure, and the mock's parsing and full conversations (lockout, declined, wrong option, short reason) |
| `test_layer3_execution.py` | 3 | 21 | Internal errors not leaked, broken confirmation channel, declined changes, booking and reschedule races, transaction rollback, cross-patient access, and web API misuse (foreign Host, wrong Content-Type, oversized or invalid JSON, forged session, out-of-order confirm) plus the full approval flow |
| `test_services.py`, `test_tools_and_agent.py` | 1–3 | 26 | The original service, tool and agent-loop tests |

## Going to production

- **Compliance:** patient data is protected health information. Get a BAA or the local
  equivalent with every processor, including the model provider, and follow your jurisdiction's
  rules (HIPAA, DPDP Act and others).
- Replace SQLite with PostgreSQL. The schema and constraints carry over.
- Put the agent behind an authenticated API (for example FastAPI) and a channel such as web
  chat or WhatsApp. Keep one `ClinicAgent` per conversation and store sessions server-side.
  Replace `cli_confirm` with a UI confirmation button.
- Add SMS/email reminders, add-to-calendar links and a staff dashboard for `handoff_requests`.
- Ship the audit log to your SIEM and monitor `model_call` token usage for cost.
