# Harbor Concierge

One AI assistant for two businesses that used to run on separate booking apps:

| Business | Type | Reference | What customers can do |
|---|---|---|---|
| **Evergreen Wellness Center** (`wellness`) | Appointment service | `APT-XXXXXX` | List providers, book, look up, reschedule, cancel appointments |
| **Petal & Stem Florist** (`florist`) | Catalog & delivery orders | `ORD-XXXXXX` | Browse/search the catalog, place, look up, update, cancel orders |

Customers chat in plain language ("send 3 Classic Red Roses to 221 Baker Street on 2027-02-14",
"move APT-7K2Q9D to tomorrow at 2pm"). The agent works out which business is meant, collects the
missing details, calls the right tool and answers with the reference ID. A live dashboard shows
every appointment and order.

Stack: **FastAPI** · **SQLite** · **Claude** tool use (Anthropic SDK, `claude-opus-5-5`) and **Google Gemini**
function calling (`google-genai`), with an automatic **offline rule-based fallback** · single-page HTML/JS frontend.

## Quick start

Requires Python 3.11+.

```powershell
python -m venv .venv
```

```powershell
.venv\Scripts\python -m pip install -r requirements.txt
```

```powershell
.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
```

Open http://localhost:8000. With no credentials the app runs in **Offline Mock Mode**; everything works
without network access. To use the AI agents, copy `.env.example` to `.env`, then:

- **Claude:** run `ant auth login` once (browser sign-in, no key to copy), or set `ANTHROPIC_API_KEY`.
- **Gemini:** set `GEMINI_API_KEY`.

In `auto` mode each turn tries Claude, then Gemini, then the offline agent. The header badge shows
which one is active; hover it to see the fallback order.

### Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Claude key (or use `ant auth login`). Claude is tried first. |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Claude model. |
| `CLAUDE_EFFORT` | `medium` | `low` … `max`: how hard Claude thinks per step (cost vs. care). |
| `GEMINI_API_KEY` | — | Google AI Studio key; Gemini is tried after Claude. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Any Gemini model that supports function calling. |
| `AGENT_MODE` | `auto` | `auto` (Claude → Gemini → offline), `claude` or `gemini` (only that one, then offline), `mock` (offline only). |
| `DB_PATH` | `data/harbor.db` | SQLite file; created and seeded on start. Delete it to reset data. |
| `BUSINESSES_CONFIG_PATH` | `businesses.json` | Business & tool registry. |

## How it works

```
Browser ── POST /api/chat ──▶ Orchestrator (history: last 20 messages per session_id)
                                 │
         ┌───────────────────────┼───────────────────────┐
   ClaudeAgent    ──fails──▶  GeminiAgent  ──fails──▶  MockAgent (offline)
   Messages API tool use      function calling         prefix/keyword routing,
   both: tools + system prompt generated from the      regex entity extraction,
   registry, up to 6 tool steps per turn               multi-turn slot filling
         └───────────────────────┼───────────────────────┘
                          ToolDispatcher
                 ┌───────────────┴───────────────┐
        local services (SQLite)            HttpAdapter (httpx)
   AppointmentService · OrderService   any "adapter": "http" business
```

- **Fallback.** If a provider isn't configured, or its call fails before any tool ran, the turn moves to
  the next one and the response carries `fallback_reason`. If a call fails *after* a tool ran, the request
  is not repeated elsewhere (that could double-book); the reply says what was done.
- **Claude details.** `claude-opus-5-5` with `effort` from `CLAUDE_EFFORT`, prompt caching on the
  tools + system prompt, and the server-side `fallbacks: "default"` option (beta), so a request the
  model declines is retried on a fallback model inside the same call. If that also declines, the
  assistant says it can't help; it is not re-sent to Gemini.
- **Business rules** live in the services, so the LLM agent, the offline agent and the REST API behave
  the same: required-field checks, no past dates, double-booking checks per provider/date/time
  (also on reschedule), fuzzy item matching, stock checks, `total_price = round(price × qty, 2)`,
  and no changes to cancelled bookings/orders.
- **Offline agent.** Routes by reference prefix first, then keyword overlap, then an open draft.
  Understands `YYYY-MM-DD`, today/tomorrow/weekdays, `10:30`, `3pm`, names ("my name is…"),
  street addresses, phone numbers, quantities, quoted gift messages, provider/specialty and catalog
  item names. Missing required fields are asked one at a time; "never mind" drops the draft.

## Adding a business at runtime

`businesses.json` describes every business and its tools. `POST /api/businesses` validates a new
config, saves it to the file and exposes its tools to both agents straight away. HTTP businesses
need no code: path parameters use `{param}`, `GET` sends the rest as query parameters, other
methods as a JSON body, and `auth_header_env` names an environment variable holding a Bearer token.

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:8000/api/businesses -ContentType 'application/json' -InFile examples/bistro_business.json
```

Then chat "I'd like to reserve a table at Lakeside Bistro" and the offline agent asks for each field
using the `prompt` texts in the config. (The example `base_url` is a placeholder; point it at a real API.)

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | Web app |
| GET | `/api/health` | `{status, mode: claude\|gemini\|mock, model, providers}` |
| POST | `/api/chat` | `{session_id, message}` → `{reply, domain, mode, tool_calls, fallback_reason?}` |
| POST | `/api/chat/reset` | `{session_id}`: clear history and any unfinished draft |
| GET / POST | `/api/businesses` | List / register or update a business |
| GET | `/api/wellness/providers?specialty=` | Providers |
| GET | `/api/wellness/appointments?patient_name=` | Appointments, newest first |
| GET | `/api/florist/catalog?query=` | Catalog |
| GET | `/api/florist/orders?customer_name=` | Orders, newest first |

## Project layout

```
app/
  main.py              create_app(...) factory + routes (uvicorn app.main:app)
  config.py            settings from env/.env
  database.py          schema + seed data (4 providers, 5 catalog items)
  services/            appointments.py, orders.py, registry.py, dispatcher.py, http_adapter.py
  agent/               orchestrator.py, claude_agent.py, gemini_agent.py, prompt.py, mock_agent.py, extract.py
businesses.json        business & tool registry
static/index.html      chat + live dashboard
examples/              sample HTTP business config
tests/test_workflows.py
```

## Tests

```powershell
.venv\Scripts\python -m pytest -q
```

Each test builds its own app with a temporary SQLite DB and a copy of `businesses.json`, and uses
`httpx.MockTransport` for the external HTTP business. Covered: health; appointment book → verify →
reschedule → double-booking refusal → cancel; catalog → order (quantity and total) → update → cancel
→ out-of-stock refusal; multi-turn slot filling (appointment and order) and reset; runtime
registration of an HTTP business with a multi-turn chat dispatched through the HTTP adapter.

## Before production

- Customers are not authenticated: anyone who knows a reference or name can look it up or change it.
- Chat sessions live in memory (lost on restart, not shared between workers).
- Provider working days are shown but not enforced when booking.
- Appointment details may be health information; check compliance requirements before sending
  real patient data to an LLM provider.
