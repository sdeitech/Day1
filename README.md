# Day1
AI Training

## Booking agent (Python console app)

A console chat agent, built on Claude, that takes bookings in two settings:

1. **Clinic appointment**: find a doctor, check free slots, book, look up or cancel an appointment.
2. **Flower shop order**: browse flowers, check stock, place, look up or cancel a delivery order.

The agent asks the user for any missing details, calls tools to check availability and make the booking, and asks you to confirm (y/n) before it books or cancels anything.

### Setup

```bash
pip install -r requirements.txt
cp .env.example .env        # then put your API key in .env
python main.py              # on Windows: py main.py
```

`.env` settings:

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | yes | | Your Claude API key |
| `CLAUDE_MODEL` | no | `claude-opus-5-5` | Model to use |
| `CLAUDE_EFFORT` | no | `medium` | `low`, `medium`, `high`, `xhigh` or `max` |
| `SHOW_TOOL_CALLS` | no | `false` | Print each tool call the agent makes |

`.env` is in `.gitignore`, so your key is never committed.

### Example

```
What would you like to book?
  1. Clinic appointment
  2. Flower shop order
Choose an option: 1

Agent: Hello! I can help you book, check or cancel a doctor's appointment. How can I help?
You: I have a toothache, can I see a dentist tomorrow?
Agent: Dr. Rahul Verma (Dentist) has these slots tomorrow: 09:00, 09:30, ... Which time suits you?
...
--- Please confirm: book appointment ---
  Doctor Id: D2
  Date: 2026-12-12
  Time: 10:00
  ...
Proceed? (y/n): y
Agent: You're booked! Your booking id is APT-1001.
```

### Project layout

| File | What it does |
|---|---|
| `main.py` | Console entry point: menu, chat loop, confirmation prompt |
| `agent.py` | `BookingAgent`: the tool-use loop on the Claude Messages API |
| `config.py` | Loads settings from `.env` |
| `contexts/base.py` | `Tool` and `BookingContext` types shared by every context |
| `contexts/clinic.py` | Clinic doctors, slots, prompt and tools |
| `contexts/flower_shop.py` | Flower catalogue, stock, prompt and tools |

Bookings are kept in memory, so they are cleared when the program exits.

To add another context (a salon, a restaurant table, ...), copy one of the context modules, change its data, prompt and tools, and add it to `AVAILABLE` in `contexts/__init__.py`.
