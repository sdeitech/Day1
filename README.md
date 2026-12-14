# Clinic Booking Agent

A chat assistant that books, reschedules and cancels clinic appointments. It runs as a small local web app: a chat window on the left and the patient's appointments on the right.

Every change (book, reschedule, cancel) is shown as a **confirmation card**. Nothing changes until the user presses Confirm.

> **Sample data only.** The clinicians, the patient ("Alex Morgan") and the appointment slots are made up. This is a demo, not a production booking system. Do not enter real patient information.

## Features

- Find a clinician by specialty, name, or telehealth availability (11 sample clinicians).
- Show open slots for the next 60 days (weekdays, with a lunch break; some slots are already taken).
- Book, reschedule and cancel appointments, with double-booking checks.
- Confirmation card before every change. Typing a new message while a card is open counts as declining it.
- Emergency rule: if a message describes an emergency, the assistant points the user to the emergency number (default `000`) instead of booking.
- Appointments are saved to `data/appointments.json`, so they survive restarts.

## Two modes

| Mode | When | What it does |
| --- | --- | --- |
| **AI mode** | `ANTHROPIC_API_KEY` is set | Claude understands free-form requests and calls the booking tools. |
| **Demo mode** | No key, or `DEMO_MODE=1` | A rule-based assistant with a guided flow. It needs no credentials. It handles common phrases such as "Book a GP appointment this week" or "Cancel my appointment" but not free-form requests. |

A banner in the page shows which mode is active.

## Requirements

- Node.js 20.12 or newer

## Quick start

```bash
npm install
npm start
```

Open http://127.0.0.1:4310.

With no key set, the app starts in demo mode. To use the AI assistant, create a `.env` file in the project root:

```bash
ANTHROPIC_API_KEY=your-key-here
```

Then restart. The key stays on the server; the browser never sees it. `.env` is git-ignored.

## Configuration

All settings are optional environment variables (put them in `.env`).

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | none | Turns on AI mode. |
| `PORT` | `4310` | Port to listen on. |
| `CLINIC_AGENT_MODEL` | `claude-opus-5-5` | Claude model to use in AI mode. |
| `CLINIC_TIMEZONE` | `Australia/Sydney` | Clinic time zone for slots and "today". |
| `EMERGENCY_NUMBER` | `000` | Number shown when a message sounds like an emergency. |
| `DEMO_MODE` | unset | Set to `1` to force demo mode even if a key is set. |

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Start the server. |
| `npm run dev` | Start with auto-reload on file changes. |
| `npm test` | Run the tests. |
| `npm run typecheck` | Type-check with `tsc`. |

## How it works

```
Browser (public/)  ──►  server.ts  ──►  BookingAgent  ──►  Claude  or  DemoModel
                                            │
                                            └──►  tools  ──►  AppointmentStore  ──►  data/appointments.json
```

- `BookingAgent` runs the conversation. Each turn allows at most 12 model calls.
- The model never changes appointments directly. It calls one of six tools: `search_clinicians`, `get_available_slots`, `list_my_appointments`, `book_appointment`, `reschedule_appointment`, `cancel_appointment`.
- The three tools that change data are **gated**: the agent turns the call into a confirmation card and waits. Only an explicit Confirm runs it.
- `DemoModel` implements the same interface as the Claude client, so the rest of the app is identical in both modes.

### API

| Method and path | Purpose |
| --- | --- |
| `GET /api/status` | Current mode (`ai` or `demo`). |
| `POST /api/chat` | Send a message; returns the reply and any confirmation card. |
| `POST /api/confirm` | Confirm or decline a pending card. |
| `GET /api/appointments` | The patient's appointments. |

## Project layout

```
src/
  server.ts          HTTP server and routes
  agent/
    agent.ts         BookingAgent: conversation loop and confirmation queue
    tools.ts         Tool definitions and confirmation-card text
    prompt.ts        System prompt (scheduling only, emergency rule)
    demoModel.ts     Rule-based assistant used in demo mode
  clinic/
    data.ts          Sample clinicians and patient
    store.ts         AppointmentStore: slots, booking rules, persistence
    time.ts          Clinic-local date and time helpers
public/              Chat UI (index.html, app.js, styles.css)
test/                agent.test.ts, demo.test.ts
```

## Safety and privacy

- The server listens on `127.0.0.1` only. There is no sign-in, so do not expose it on a network.
- In AI mode, chat messages are sent to the Anthropic API. Use made-up details when testing.
- The assistant only handles scheduling. It gives no medical advice.

## Limitations

- One built-in demo patient, no accounts or sign-in.
- Slots are generated from sample data, not a real calendar.
- Demo mode understands fixed phrases only.
- The AI path needs a valid `ANTHROPIC_API_KEY`; keys from other providers will not work.
