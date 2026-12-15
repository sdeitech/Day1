# Agent Use Case 1: Clinic Appointment & Florist Order Booking Agent

An interactive agent that books **clinic appointments** and **florist orders** by talking to the user.
It understands the request (LLM = brain), reads and writes real data through tools
(tools = body), and **asks for missing information** before it books anything.

Built with the [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/).

## How it maps to the session

| Concept from session | Where it is in the code |
|---|---|
| Intelligence layer (LLM) | `Agent(...)` objects in `booking_agent/agent_setup.py`, model set by `AGENT_MODEL` |
| Tools (access to real data) | `booking_agent/clinic_tools.py`, `booking_agent/florist_tools.py` |
| Real data (database) | SQLite in `booking_agent/db.py`, seeded with doctors and products |
| Playbook the agent follows | `CLINIC_PLAYBOOK`, `FLORIST_PLAYBOOK`, `COMMON_RULES` in `agent_setup.py` |
| Runtime environment (clinic or florist?) | `APP_RUNTIME` / `--runtime`: `clinic`, `florist`, or `auto` |
| Intent detection ("order" is generic) | `auto` mode: Triage Agent hands off to the Clinic or Florist agent, asks if unclear |
| Asks for missing info | Playbook rules + tools return `ERROR: ...` text the agent turns into a question |
| Validate and loop | Tools validate (past dates, phone, stock, slot clashes); agent re-asks and retries |

## Architecture

```
User ──► Triage Agent (auto mode) ──handoff──► Clinic Agent ──► list_doctors / check_availability /
            "clinic or flowers?"        │                         book_appointment / find / cancel
                                        └────► Florist Agent ─► list_products / check_delivery_slots /
                                                                  place_order / track_order
                                                       │
                                                 SQLite (data/booking.db)
```

## Setup (Windows)

```powershell
cd D:\DayUser\Kunika\AgenticAi\Agent-usecase-1
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
copy .env.example .env      # then put your OPENAI_API_KEY in .env
```

## Run

```powershell
python main.py                    # auto: detects clinic vs florist
python main.py --runtime clinic   # runs as the clinic's software
python main.py --runtime florist  # runs as the florist's software
```

Or use the web UI:

```powershell
python server.py                  # then open http://127.0.0.1:8050
```

Run the tool tests (no API key needed):

```powershell
python -m pytest -q
```

Delete `data\booking.db` to reset bookings and stock.

## Example conversation

```
You: I want to book an order
Triage Agent: Sure! Is this a clinic appointment or a flower order?
You: flowers for my mom's birthday tomorrow
Florist Agent: Here are some good picks: Red Rose Bouquet (Rs.899), Mixed Seasonal Bouquet (Rs.1199),
               Birthday Flowers + Cake Combo (Rs.2299). Which one, and how many?
You: the combo, 1
Florist Agent: Tomorrow has morning, afternoon and evening slots free. Which slot, and what is the
               delivery address, your name and phone number? Would you like a card message?
...
Florist Agent: CONFIRMED. Order ORD-1 ... Total Rs.2299.
```

```
You: I have a toothache, can I see someone on Monday?
Clinic Agent: That sounds like a Dentist visit - Dr. Rakesh Verma (Rs.800) is in on Monday.
              Free slots: 10:00, 10:30, 11:00 ... Which time suits you, and your name and phone?
```

## Seed data

- **Doctors:** General Physician (Mon-Sat 9-13), Dentist (Mon/Wed/Fri 10-17),
  Dermatologist (Tue/Thu/Sat 11-16), Pediatrician (Mon-Fri 14-19). 30-minute slots.
- **Products:** 6 items; *Sunflower Basket* is out of stock on purpose, to test the agent.
- **Delivery:** morning / afternoon / evening, max 3 orders per slot.

## Using another model

Set `AGENT_MODEL` in `.env`. Any OpenAI model name works directly. For other providers
(Claude, Gemini, etc.) install the LiteLLM extra, `pip install "openai-agents[litellm]"`,
then use e.g. `AGENT_MODEL=litellm/anthropic/claude-sonnet-4-5` and set that provider's
API key (e.g. `ANTHROPIC_API_KEY`).

## Ideas to extend

- Replace SQLite with real APIs (Calendly, clinic ERP, Shopify) by changing only the tool functions.
- Add a guardrail agent that blocks medical-advice questions.
- Add a FastAPI or Streamlit front end and call `Runner.run(...)` from it.

## Submitting (per session instructions)

Create a branch named after your official email ID in the training repo and push this folder to it:

```powershell
git checkout -b <your-official-email-id>
git add .
git commit -m "Agent use case 1: clinic and florist booking agent"
git push -u origin <your-official-email-id>
```
