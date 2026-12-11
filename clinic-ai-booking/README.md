# CareWell Clinic — AI Booking Agent

A clinic appointment system where patients book by **chatting with an AI receptionist** named **Aria**.
Patients write the way they talk ("I have a skin rash, can I see someone this week?"), and Aria picks the right doctor, checks real availability, confirms the details and books the slot. Staff see every booking live on a dashboard.

It runs entirely on your computer (`http://localhost:4100`). The AI is **Google Gemini** (free tier) by default, and you can switch to **Anthropic Claude** with one setting.

---

## Table of contents

1. [Features](#features)
2. [How it works (the idea in one picture)](#how-it-works)
3. [The agent loop, step by step](#the-agent-loop-step-by-step)
4. [The agent's tools](#the-agents-tools)
5. [Booking rules and safety](#booking-rules-and-safety)
6. [Tech stack](#tech-stack)
7. [Project structure](#project-structure)
8. [Database](#database)
9. [Getting started](#getting-started)
10. [Configuration](#configuration)
11. [HTTP API](#http-api)
12. [Testing without the AI](#testing-without-the-ai)
13. [Example conversation](#example-conversation)
14. [Troubleshooting](#troubleshooting)
15. [Limitations and ideas for next steps](#limitations-and-ideas-for-next-steps)

---

## Features

### For patients: chat with Aria
- **Book in plain language.** Describe your problem or name a doctor; Aria suggests the right specialist.
- **Real availability only.** Aria always checks the schedule before offering times. It never makes up a slot.
- **Confirms before booking.** Aria collects your name, phone number and reason, reads back doctor, date, time and fee, and books only after you say yes.
- **Look up, reschedule or cancel** your appointments using your phone number.
- **Emergency guidance.** For emergency symptoms, Aria tells the patient to call 112 or go to the nearest ER. It never diagnoses or gives treatment advice.
- **Suggested prompts** to start with, and a **New chat** button to start over.
- **See what the agent did.** Under each reply, click the ⚙ line to see which tools Aria called, with what input, and what came back. Useful for learning and debugging.

### For staff: dashboard
- **Live stats:** upcoming appointments, today's appointments, cancellations, total patients.
- **Upcoming appointments table** with patient, phone, doctor and reason, plus a **Cancel** button. New bookings flash so you notice them.
- **Doctor roster** with specialty, working days, hours and fee.
- Updates automatically after each AI action and every 15 seconds.

### Under the hood
- **Two AI providers, one codebase.** Gemini (default) or Claude, selected with `AI_PROVIDER`. The tools, rules, database and UI are shared.
- **Automatic fallback for Gemini.** If the main model is overloaded (503) or out of free quota (429), the app retries, then moves on to backup models.
- **No double booking, guaranteed.** Checked in code and enforced again by a unique index in the database.
- **Zero native dependencies.** Uses Node's built-in SQLite (`node:sqlite`); nothing to compile, no database server to install.

---

## How it works

The key idea: **the AI never touches the database.** It is given a small set of safe actions (*tools*) and decides which ones to use while it talks to the patient. Our code runs the tool, enforces the rules and hands the result back.

```
 ┌──────────────┐   message    ┌──────────────┐   prompt + tools   ┌─────────────────────┐
 │   Browser    │ ───────────► │  server.js   │ ─────────────────► │  AI model           │
 │  (chat UI)   │ ◄─────────── │  (Express)   │ ◄───────────────── │  Gemini or Claude   │
 └──────────────┘  reply+trace └──────┬───────┘  "call a tool"      └─────────────────────┘
                                      │
                                      ▼  runTool(name, input)
                               ┌──────────────┐        ┌───────────────────┐
                               │   tools.js   │ ─────► │  SQLite clinic.db │
                               │ (rules live  │ ◄───── │  doctors          │
                               │    here)     │        │  patients         │
                               └──────────────┘        │  appointments     │
                                                       └───────────────────┘
```

---

## The agent loop, step by step

This is the heart of an "AI agent". It lives in `providers/gemini.js` (and `providers/claude.js`).

1. The patient sends a message. The server adds it to that chat's **history**, which is kept in memory per browser session.
2. The server sends the AI three things: the **system prompt** (Aria's role and rules, plus today's date and time), the **history**, and the **tool list** (name, description, JSON schema for each tool).
3. The AI replies in one of two ways:
   - **Text:** a normal answer for the patient. Done; it goes back to the browser.
   - **Function calls:** e.g. `find_available_slots({doctor_id: 3, date_from: "2026-12-12"})`.
4. For each function call, the server runs the matching function in `tools.js`. That function checks the rules and reads or writes the database.
5. The results (or a clear error message such as "That slot was just taken") are sent back to the AI as the next turn.
6. Go back to step 3. The AI may call more tools (e.g. check slots, then book) until it has a final answer. There is a safety cap of 12 tool rounds per message.
7. The server returns the reply **plus a trace** of every tool call, which the UI shows under the ⚙ line.

Because errors come back to the AI as results, it can recover by itself. For example, if a slot is taken, it apologizes and offers the next free one.

---

## The agent's tools

Defined in `tools.js`. Each tool has a description and JSON schema (what the AI sees) and a function (what actually runs).

| Tool | What it does | Inputs |
|---|---|---|
| `list_doctors` | Lists doctors with specialty, what they treat, days, hours, fee | `specialty` (optional filter) |
| `find_available_slots` | Free slots for one doctor across up to 14 days | `doctor_id`, `date_from`, `date_to` (optional) |
| `book_appointment` | Books a slot; creates the patient record if new | `doctor_id`, `start_at`, `patient_name`, `phone`, `reason`, `email` (optional) |
| `find_my_appointments` | A patient's upcoming appointments | `phone` |
| `cancel_appointment` | Cancels an appointment | `appointment_id`, `phone` |
| `reschedule_appointment` | Moves an appointment to another free slot with the same doctor | `appointment_id`, `phone`, `new_start_at` |

Times use the clinic's local time in the format `YYYY-MM-DDTHH:MM` (e.g. `2026-12-14T10:30`).

---

## Booking rules and safety

All enforced **in code**, so the AI cannot break them even if it tries:

- Only on the doctor's **working days** and within their **hours**.
- **Lunch breaks** are skipped (one hour from each doctor's `lunch_start`).
- Slots must match the doctor's **slot length** (20 or 30 minutes); no odd times like 10:07.
- **No past times.**
- **No double booking**: checked in code, and a unique database index refuses a second active booking for the same doctor and time.
- **Cancel and reschedule need the matching phone number**, so one patient can't change another's booking.
- Phone numbers are normalized (spaces and dashes removed), so `+91 90000 11111` and `+919000011111` are the same patient.

Instructions for the AI's behavior (in the system prompt in `agent.js`):
- Always confirm with the patient before booking, cancelling or rescheduling.
- Never invent availability.
- No diagnosis or medical advice; direct emergencies to 112 or the ER.
- Keep replies short and friendly, with 12-hour times.

---

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | **Node.js 22.13+** | Has built-in SQLite and `.env` loading |
| Web server | **Express** | Small and simple |
| Database | **SQLite** via `node:sqlite` | A single file, no server, nothing to compile |
| AI (default) | **Google Gemini** via `@google/genai` | Free tier with function calling |
| AI (optional) | **Anthropic Claude** via `@anthropic-ai/sdk` | Stronger at multi-step agent tasks (paid) |
| Frontend | One **HTML file** with plain JS and CSS | No build step |

---

## Project structure

```
clinic-ai-booking/
├── server.js              # Express server: serves the UI and the HTTP API
├── agent.js               # Aria's system prompt, chat sessions, picks the AI provider
├── providers/
│   ├── gemini.js          # Gemini agent loop + retries + fallback models
│   └── claude.js          # Claude agent loop (Messages API with tool use)
├── tools.js               # The 6 tools: schemas for the AI + functions with all booking rules
├── db.js                  # SQLite schema and seed doctors
├── public/
│   └── index.html         # Patient chat + staff dashboard (single page)
├── .env.example           # Settings template (copy to .env)
├── clinic.db              # Created on first run (your data; git-ignored)
└── package.json
```

---

## Database

Created automatically in `clinic.db` on first start, with 5 sample doctors.

**doctors**: `id, name, specialty, bio, work_days (0=Sun…6=Sat), start_time, end_time, lunch_start, slot_minutes, fee`

**patients**: `id, name, phone (unique), email, created_at`

**appointments**: `id, doctor_id, patient_id, start_at, end_at, reason, status (booked | cancelled), created_at`

Sample doctors:

| Doctor | Specialty | Days | Hours | Fee |
|---|---|---|---|---|
| Dr. Ananya Mehta | General Physician | Mon–Sat | 09:00–17:00 | ₹500 |
| Dr. Rohan Kapoor | Cardiologist | Mon, Wed, Fri | 10:00–16:00 | ₹1200 |
| Dr. Sara Thomas | Dermatologist | Tue, Thu, Sat | 11:00–18:00 | ₹900 |
| Dr. Vikram Singh | Orthopedic | Mon, Tue, Thu, Fri | 09:30–15:30 | ₹1000 |
| Dr. Priya Nair | Pediatrician | Mon–Fri | 09:00–14:00 | ₹700 |

To change doctors, edit the `seed` list in `db.js`, delete `clinic.db` and restart.

---

## Getting started

### 1. Requirements
- **Node.js 22.13 or newer.** Check with `node -v`.
- A **Google account** (for a free Gemini key).

### 2. Install

```bash
cd clinic-ai-booking
npm install
cp .env.example .env
```

### 3. Get a free Gemini API key
1. Open **https://aistudio.google.com/apikey**
2. Sign in with your Google account and accept the terms.
3. Click **Create API key** (let it create a Google Cloud project if asked).
4. Copy the key and paste it into `.env`:
   ```
   GEMINI_API_KEY=your-key-here
   ```

Keep the key private. `.env` is git-ignored, so it won't be committed.

### 4. Run

```bash
npm start
```

Open **http://localhost:4100**. The terminal should print something like:

```
CareWell AI booking running at http://localhost:4100  — gemini / gemini-3.8-flash, GEMINI_API_KEY found
```

For development, `npm run dev` restarts the server automatically when you edit a file.

### Using Claude instead of Gemini

In `.env`:

```
AI_PROVIDER=claude
ANTHROPIC_API_KEY=your-anthropic-key
```

You can get a key at https://platform.claude.com. Claude is paid (pay-as-you-go).

### Reset all data

Stop the server, delete `clinic.db`, and start it again. You get the sample doctors back with no bookings.

---

## Configuration

All settings live in `.env`:

| Variable | Default | Meaning |
|---|---|---|
| `AI_PROVIDER` | `gemini` | `gemini` or `claude` |
| `GEMINI_API_KEY` | — | Your Gemini key (required for Gemini) |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Main Gemini model |
| `GEMINI_FALLBACK_MODELS` | `gemini-3.7-flash,gemini-3.5-flash,gemini-2.5-flash` | Tried in order when the main model is busy or out of quota |
| `ANTHROPIC_API_KEY` | — | Your Claude key (required for Claude) |
| `CLAUDE_MODEL` | `claude-opus-5-5` | Claude model |
| `PORT` | `4100` | Web server port |

To see which Gemini models your key can use, look in AI Studio. Model names change over time.

---

## HTTP API

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/chat` | Send a chat message. Body: `{ "sessionId": "...", "message": "..." }`. Returns `{ reply, trace }` |
| `POST` | `/api/reset` | Forget a chat session. Body: `{ "sessionId": "..." }` |
| `GET` | `/api/dashboard` | Stats, doctors, upcoming appointments, AI provider and model |
| `POST` | `/api/appointments/:id/cancel` | Staff cancel |
| `POST` | `/api/tools/run` | Run any tool directly, without the AI (for testing). Body: `{ "name": "...", "input": { ... } }` |

`/api/tools/run` and the staff endpoints have **no login**. That's fine for a local demo; add authentication before putting this anywhere public.

---

## Testing without the AI

You can test every rule without an API key by calling the tools directly:

```bash
# Free slots for Dr. Mehta on a date
curl -s localhost:4100/api/tools/run -H 'content-type: application/json' \
  -d '{"name":"find_available_slots","input":{"doctor_id":1,"date_from":"2026-12-14"}}'

# Book a slot
curl -s localhost:4100/api/tools/run -H 'content-type: application/json' \
  -d '{"name":"book_appointment","input":{"doctor_id":1,"start_at":"2026-12-14T10:00","patient_name":"Test Patient","phone":"9000011111","reason":"fever"}}'

# Try to double-book the same slot (should fail)
curl -s localhost:4100/api/tools/run -H 'content-type: application/json' \
  -d '{"name":"book_appointment","input":{"doctor_id":1,"start_at":"2026-12-14T10:00","patient_name":"Someone Else","phone":"9111122222","reason":"cold"}}'
```

Use a future date that falls on one of the doctor's working days.

---

## Example conversation

> **Patient:** I have a skin rash, can I see someone this week?
> *⚙ Agent used 2 tool calls: `list_doctors`, `find_available_slots`*
> **Aria:** Yes! Our Dermatologist, **Dr. Sara Thomas**, can see you (fee ₹900). She has openings tomorrow, Sat 12 Dec: 11:00 AM, 12:00 PM, 3:00 PM, 4:30 PM. Which works for you? Please share your full name and phone number.
>
> **Patient:** 11 AM tomorrow works. Name: Test Patient, phone 9000011111
> **Aria:** Please confirm: Dr. Sara Thomas (Dermatologist), Sat 12 Dec at 11:00 AM, reason: skin rash, fee ₹900, phone 9000011111. Shall I book it?
>
> **Patient:** Yes, please book it
> *⚙ Agent used 1 tool call: `book_appointment`*
> **Aria:** Your appointment is confirmed! Appointment ID #1 … CareWell Clinic, 21 Park Street.

The booking appears on the staff dashboard right away.

---

## Troubleshooting

| What you see | What to do |
|---|---|
| `No GEMINI_API_KEY set` | Add the key to `.env` and restart the server |
| `Gemini rejected the API key` | Copy the key again from AI Studio; check for missing characters |
| `Gemini is overloaded right now` | Google's free models are busy. Wait a minute and try again; the app already retries and tries the backup models |
| `Gemini free-tier limit reached` | You hit the free per-minute or per-day limit. Wait, or add more models to `GEMINI_FALLBACK_MODELS` |
| `Gemini model "…" not found` | Set `GEMINI_MODEL` to a model your key has in AI Studio |
| Replies take 15–20 seconds | Normal when the free tier is busy and the app is retrying |
| `EADDRINUSE` on start | Port 4100 is in use. Set `PORT=4200` in `.env` |
| `Cannot find module 'node:sqlite'` | Upgrade Node to 22.13 or newer |

---

## Limitations and ideas for next steps

**Current limitations (it's a local demo):**
- Chat history lives in server memory and is lost when the server restarts. Bookings are saved in the database.
- No login for staff, and no patient identity check beyond the phone number.
- One clinic, one timezone.
- Free-tier Gemini can be slow or busy at peak times, and is less reliable than paid models for multi-step tasks.
- Don't use real patient data on a free AI tier: the provider may use it to improve its models.

**Ideas to build next:**
- SMS or WhatsApp confirmations and reminders
- Staff login, plus a page to add doctors and edit their hours and leave days
- Save chat history in the database
- Voice booking over the phone
- Multiple clinics or branches
- Payment of the consultation fee at booking
