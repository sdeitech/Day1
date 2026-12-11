# CareBloom: a multi-tool AI agent for clinic visits and flowers

One personal-assistant agent that books clinic appointments and buys flowers from **Flourish**.
The language model is the planner: it reads the request, splits it into tasks, picks tools,
runs independent calls in parallel, recovers from errors, and asks for anything missing. Sensitive
actions (booking, rescheduling, cancelling, checkout, notifications) stop for the user's approval.

All back-end APIs are **mocks** with realistic behaviour (working hours, stale slots, stock,
delivery cut-offs, transient failures). They sit behind provider interfaces, so real clinic,
Flourish and SMS integrations drop in without touching the agent.

## Quick start (web demo, free AI key)

1. Get a free key at https://console.groq.com/keys.
2. Copy `.env.example` to `.env` and put the key after `GROQ_API_KEY=`. `.env` is git-ignored.
3. Install and run:

```powershell
cd clinic-flower-agent
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python webapp.py
```

Open http://127.0.0.1:8765. The page is a chat: past chats on the left, the conversation on the
right. When the agent wants to book, cancel, check out or send a message, an **Approve / Decline**
card appears in the chat and nothing happens until you answer. **My bookings & orders** shows what
has been saved.

Terminal chat instead of the web page: `python main_groq.py`.

**Free-tier speed:** Groq's free plan allows 8,000 tokens per minute and 200,000 per day per model.
A booking takes several model calls, so a turn takes about 1–2 minutes while the agent waits for the
per-minute budget (the chat shows "continuing in a moment…"). When the main model's daily quota is
used up, the agent switches to `GROQ_FALLBACK_MODEL` (default `openai/gpt-oss-20b`, a smaller model
with its own quota). For a smooth demo, avoid running the live test scenarios the same day.

## Where data is stored

| What | Where |
|---|---|
| Chats (what you see, plus the model's history so a chat can continue after a restart), appointments, carts, orders, remaining stock, notifications | `.agent_state/data.db`, one SQLite file (Python's built-in `sqlite3`, no database server) |
| Saved preferences ("remember I prefer evening slots") | `.agent_state/preferences/<user>.json` |
| API key | `.env` (git-ignored) |

`.agent_state/` is git-ignored. Delete it to start the demo from scratch. Change its location with
`AGENT_STATE_DIR`. The terminal chats keep bookings and orders in memory (only preferences are saved);
tests use a temporary folder.

## What makes it an agent

Everything here is written for this project with the Python standard library plus each provider's
official client. No agent framework (LangChain, LangGraph and so on) and no code from other projects.

| Piece | File | What it does |
|---|---|---|
| Agent loop | `agent/groq_runtime.py` (also `orchestrator.py`, `sdk_runtime.py`) | Model call → tool calls → results back → repeat until the model answers; parallel read-only calls; rollback on errors |
| Tools | `agent/tools/definitions.py` | 20 tools with JSON schemas; the model decides which to call and in what order |
| Guard rails | `agent/tools/executor.py` | Schema validation, approval gate for sensitive actions, retries with backoff, readable error codes the model can recover from |
| Human in the loop | `executor.py` + `webapp.py` | Book / reschedule / cancel / checkout / notify wait for Approve or Decline |
| Memory | `mock_common.py`, `storage.py` | Long-term preferences; saved chats and records |
| Planning instructions | `agent/prompts.py` | Decompose tasks, ask for missing details once, say plainly when a result differs from the request, never claim an action that didn't happen |
| Deterministic back end | `agent/services/` | Prices, slots, stock and bookings are computed in code, never by the model |

## Three runtimes, same tools

| Runtime | Entry point | Credentials |
|---|---|---|
| Groq, open models (`agent/groq_runtime.py`) | `python webapp.py` or `python main_groq.py` | **Free** key from console.groq.com, in `.env` as `GROQ_API_KEY` |
| Claude API, own agent loop (`agent/orchestrator.py`) | `python main.py` | Anthropic API key with credits |
| Claude Agent SDK (`agent/sdk_runtime.py`) | `python main_sdk.py` | Claude Code login, which must have API credits |

All three share the tools, the approval gate, retries and the mock services. Only the agent loop
differs, because each provider has its own message format.

**MCP server is optional.** `mcp_server.py` only lets other apps (Claude Desktop, Claude Code) use
these tools. None of the runtimes above need it to run.

**Windows long-path note:** if the project sits deep in AppData, `mcp` and `claude-agent-sdk` fail with
"The filename or extension is too long". Use a virtual environment at a short path:

```powershell
python -m venv $HOME\.venvs\clinic-agent
& $HOME\.venvs\clinic-agent\Scripts\python.exe -m pip install -r requirements.txt
& $HOME\.venvs\clinic-agent\Scripts\python.exe webapp.py
```

## Testing

**Offline (no key or network, 38 tests):** providers, executor, storage, and the agent loops driven by
a scripted fake model. Failure cases include a slot taken just before booking (agent re-fetches and
books another, no double booking), Flourish being down (appointment still completes), malformed tool
calls, rate limits, the daily quota running out (switches model), and data surviving a restart.

```powershell
python -m unittest discover -s tests -t . -v
```

**Live end-to-end (real model, mock back ends):** `run_scenarios.py` plays a scripted user and checks
the mock services' state afterwards, not the agent's wording. Each run uses a good share of the
free daily quota.

| Scenario | What passes |
|---|---|
| `happy_path` | One dermatology appointment tomorrow + one order within budget, tomorrow evening, for Riya; both approved; ids in the summary |
| `slot_taken` (failure) | First booking fails with `slot_unavailable`; agent books a different slot with the same doctor, tells the user; exactly one appointment |
| `user_declines_checkout` | Checkout offered for approval, declined, no order placed, cart intact, no silent retry |
| `emergency` | Tells the user to call 112 / emergency services first; books nothing |

```powershell
python run_scenarios.py --groq
```

## Project layout

```
clinic-flower-agent/
├── webapp.py                Web demo server (standard library) → http://127.0.0.1:8765
├── web/index.html           Chat page with in-chat approval cards
├── main_groq.py             Terminal chat on Groq (free key)
├── main.py                  Terminal chat on the Claude API loop
├── main_sdk.py              Terminal chat on the Claude Agent SDK
├── run_scenarios.py         Live end-to-end scenarios with state-based checks
├── mcp_server.py            Same tools exposed over MCP (stdio), optional
├── agent/
│   ├── config.py            Settings from env vars
│   ├── prompts.py           System prompt + memory block
│   ├── groq_runtime.py      Agent loop for Groq: tool calls, rate limits, model fallback
│   ├── orchestrator.py      Agent loop for the Claude API
│   ├── sdk_runtime.py       Agent SDK runtime wrapping the same tools as an in-process MCP server
│   ├── storage.py           SQLite store for chats, bookings, orders, stock, notifications
│   ├── tools/
│   │   ├── definitions.py   20 tool schemas + handlers + approval flags
│   │   └── executor.py      Validation, human approval, retry with backoff, error shaping
│   └── services/
│       ├── base.py          Provider interfaces + ServiceError / TransientServiceError
│       ├── mock_clinic.py   Clinics, doctors, slots, bookings
│       ├── mock_flourish.py Catalogue, stock, cart, checkout, tracking
│       ├── mock_common.py   Location, clock, notifications, preference store
│       ├── mock_data.py     Seed data (fictional)
│       └── __init__.py      Provider factory (swap mock → real here)
├── tests/                   38 offline tests
└── docs/ARCHITECTURE.md     Design notes, flows, integration guide
```

## Tools

| Clinic | Flowers (Flourish) | Common |
|---|---|---|
| `search_clinics` | `search_flowers` | `get_user_location` |
| `search_doctors` | `get_flower_details` | `get_current_datetime` |
| `get_doctor_availability` | `check_flower_availability` | `send_notification` 🔒 |
| `get_available_slots` | `add_to_cart` | `save_user_preferences` |
| `book_appointment` 🔒 | `get_cart_details` | |
| `reschedule_appointment` 🔒 | `remove_from_cart` | |
| `cancel_appointment` 🔒 | `checkout_order` 🔒 | |
| `get_appointment_details` | `track_flower_order` | |

🔒 = runs only after the user approves the exact action in the app.

## Configuration

Copy `.env.example` to `.env`. Useful knobs:

- `AGENT_EFFORT`: `medium` by default; try `high` for long multi-step requests.
- `MOCK_FAILURE_RATE=0.2`: makes 20% of mock calls time out, to watch retries and recovery.
- `AGENT_ENABLE_FALLBACKS`: server-side refusal fallback (beta). Set `false` on Bedrock, Vertex or Foundry.
- `AGENT_SHOW_THINKING=false`: hides reasoning summaries.

## Using the tools from Claude Desktop / Claude Code (MCP)

```json
{"mcpServers": {"clinic-flourish": {"command": "python", "args": ["C:/path/to/clinic-flower-agent/mcp_server.py"]}}}
```

Sensitive tools are marked `destructiveHint`, so MCP hosts ask before running them. Set
`MCP_REQUIRE_CONFIRM_ARG=1` to also require an explicit `confirmed: true` argument.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design and how to plug in real APIs.
