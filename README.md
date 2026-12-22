# Day 1 – Booking agent (clinic appointments / florist orders)

An interactive agent that takes bookings in plain language. It runs in one of two
**runtime environments**: `clinic` (doctor appointments) or `florist` (flower orders).
The runtime is fixed when the agent starts, so the agent always knows which business
it serves and which tools it may use.

```
LLM (brain: intent, context, asking for missing info)
  + tools (body: real data and actions)
  + guardrails (rules applied in code)
  = agent
```

## Run

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env                    # then put your OPENAI_API_KEY in .env
python -m booking_agent --runtime clinic
python -m booking_agent --runtime florist
python -m pytest -q                     # 34 tests, no API key needed
```

`.env` holds `OPENAI_API_KEY` and `OPENAI_MODEL` (default `gpt-4.1-mini`). It is in
`.gitignore`, so the key is never committed; `.env.example` is the template to share.

Example: `book a dentist tomorrow morning` → the agent checks free slots, asks for
the name, phone and reason, sums up the booking, then asks you **y/N** before booking.

## Layout

| File | Role |
|---|---|
| `booking_agent/data.py` | Mock back-end (doctors, slots, products, stock, delivery slots) |
| `booking_agent/tools.py` | Tools, strict input validation, tool schemas per runtime |
| `booking_agent/guardrails.py` | Checks that run on each message before the LLM sees it |
| `booking_agent/agent.py` | System prompts, the tool-use loop, human confirmation, audit log |
| `booking_agent/__main__.py` | Terminal chat interface |
| `tests/` | Tests for tools, guardrails and the loop (using a fake LLM client) |

## Deterministic, intelligence, execution (for the form)

**Deterministic:** code with fixed rules and the same result every time.
- Choosing the runtime (`--runtime clinic|florist`) and the tool set it exposes.
- Business rules: clinic hours, 30-minute slots, closed on Sunday, 30-day booking window,
  delivery slot capacity, stock levels, prices and totals.
- Input validation: date format, no past dates, phone (10-digit Indian mobile), name, address,
  quantity 1–20, no double booking.
- Guardrails before the LLM: empty or too-long input, prompt-injection phrases, medical-emergency
  phrases (clinic only; the reply sends the user to 112/108).
- Loop limits: at most 12 steps per turn; booking, ordering and cancelling need human approval.

**Intelligence:** the LLM (OpenAI, via `OPENAI_MODEL`), in `agent.py`.
- Understanding intent ("I need a dentist", "send roses to my mom").
- Mapping symptoms to a specialty, without diagnosing.
- Turning relative dates into exact ones ("next Monday" → 2026-12-28).
- Finding missing details and asking for them; choosing which tool to call next.
- Explaining tool errors and offering alternatives (e.g. other free slots).
- Declining out-of-scope requests (weather, "who are you", general questions).

**Execution:** the tools that read and change the systems.
- Read-only: `list_doctors`, `check_availability`, `list_products`, `check_delivery_slots`.
- Write (a human confirms first): `book_appointment`, `cancel_appointment`, `place_order`, `cancel_order`.
- Every tool call and its result is written to `agent.audit_log`.

**Autonomy level:** semi-autonomous. The agent can look up data on its own, but every action
that changes data needs a human to confirm it (human in the loop).

## Design notes

- The tool-calling loop is written by hand on the OpenAI Chat Completions API. That keeps the
  human-confirmation step in our own code and lets the tests run offline with a fake client.
- Tools use `strict: true` function schemas, so the model always sends well-formed arguments. Business
  rules are still checked in Python, and a rule error goes back to the model as an `Error: ...` result.
- The data lives in memory and is lost on restart. Swap `data.py` / the tool functions for real APIs
  (e.g. a practice-management system, Calendly, a shop's order API) without changing the agent loop.
