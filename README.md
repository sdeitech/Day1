# Appointment Booking Agent

A conversational English-speaking agent (Node.js) that checks real availability, books,
reschedules and cancels appointments through a model-driven tool loop.

## Setup

```bash
npm install
cp .env.example .env     # put your key in it
npm start
```

Two providers are supported. `PROVIDER` in `.env` picks one:

| Provider | Key in `.env` | Notes |
|---|---|---|
| `groq` | `GROQ_API_KEY` | Free tier, 8k tokens/minute — the agent retries automatically on 429 |
| `anthropic` | `ANTHROPIC_API_KEY` | Paid, no rate-limit waits |

Add `--verbose` to watch every tool call: `node src/index.js --verbose`

## Example

```
Agent: Hi, thanks for calling Bright Smile Dental Clinic. Would you like to book,
       reschedule, or cancel an appointment?
You:   i need a cleaning next monday afternoon
Agent: Monday the 15th - I have 1:00, 2:30, or 4:00 free. Which suits you?
You:   2:30
Agent: Lovely - I just need a few details to hold that for you. Can I take your full name?
You:   Priya Sharma
Agent: Thanks Priya. And an email for the confirmation?
You:   priya@example.com
Agent: Got it. And your date of birth, for the patient record?
You:   14 March 1991
Agent: The 14th of March 1991 - and a phone number we can reach you on?
...
Agent: You're booked - Monday the 15th at 2:30 with Dr. Anita Rao. Your reference
       is APT-4F2A91, keep it handy if you need to change anything.
```

## Files

| File | What it does |
|---|---|
| `src/index.js` | Terminal chat loop |
| `src/agent.js` | Tool loop, Anthropic provider |
| `src/agent-groq.js` | Tool loop, Groq provider (+ 429 retry) |
| `src/provider.js` | Picks the provider from `PROVIDER` |
| `src/prompt.js` | The system prompt: tone, intake sequence, what to collect, safety |
| `src/tools.js` | The 5 tool schemas the model sees + their handlers |
| `src/store.js` | Slot maths and the JSON appointment store |
| `src/config.js` | Model id, business name, hours, services, staff — edit this first |

## Details collected on every booking

Service, date, time, **full name**, **email**, **date of birth**, and **phone** — all required.
A staff preference is the only optional field. `src/store.js` validates every one of them
(name must have a surname, email must parse, DOB must be a real past date) and stores the
customer's age alongside the booking.

## Tools the agent has

- `check_availability` — free slots for a service on a date
- `book_appointment` — creates a booking, returns a reference
- `find_booking` — look up by reference or phone
- `reschedule_appointment` — moves a booking, restores the original if the new slot is taken
- `cancel_appointment` — cancels by reference

## Adapting it

- **Different business?** Edit `src/config.js` (services, staff, hours) and the first
  paragraph of `src/prompt.js`.
- **Real database or calendar?** Replace the functions in `src/store.js`. The agent and
  tools don't change.
- **Web/WhatsApp instead of terminal?** `BookingAgent` keeps its own history — create one
  per conversation and call `agent.send(text)`; drop `src/index.js`.

Appointments are stored in `data/appointments.json`.
