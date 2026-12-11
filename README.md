# Clinic booking agent

A terminal chat assistant that books, finds, reschedules and cancels clinic appointments.

The model handles the conversation and picks the tools. Plain Python in `store.py` makes every booking decision: opening hours, 30-minute slots, weekdays only, no past dates, a 30-day booking window and no double booking. The model can't get around these rules, because it can only change bookings through the tools. It also asks for a clear "yes" before it books, cancels or moves anything.

## Files

| File | What it does |
|---|---|
| `booking-agent/booking_agent.py` | The agent: system prompt, 6 tools, chat loop |
| `booking-agent/store.py` | Doctors, slots, booking rules. Saves to `bookings.json` |
| `booking-agent/test_store.py` | Tests for the rules (no AI, no network) |

## Run it

Needs Python 3.10+ and the Claude Code CLI signed in (`claude`). The agent uses that login, so you don't need an API key.

```bash
cd booking-agent
pip install --no-binary claude-agent-sdk claude-agent-sdk   # small install; uses your existing `claude` CLI
python booking_agent.py
```

```
you> I need a dentist next Monday morning
  [list_doctors {}]
  [free_slots {"doctor_id": "D2", "date": "2026-12-14"}]
agent> Dr. Arjun Mehta has 09:00, 09:30, 10:00 ... Which time works?
```

Tests (from `booking-agent/`): `python -m unittest -v`

## Tools

`list_doctors`, `free_slots`, `book`, `find_bookings` (by phone), `cancel`, `reschedule`.

Built-in Claude Code tools (files, shell, web) are turned off with `tools=[]`, so the agent can only use these six.
