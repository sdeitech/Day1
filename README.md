# Clinic & Flower Booking Agent

A multi-agent AI assistant that books **doctor appointments** and **flower deliveries**. It runs on Node.js 20+ with **zero npm dependencies** and works with a **free Google Gemini API key**.

## Run it (2 minutes)

```bash
# 1. Add your free key (https://aistudio.google.com/apikey) to .env
#    GEMINI_API_KEY=your-key-here

# 2. Check that everything works (no key needed)
npm test

# 3a. Web chat UI → http://localhost:3000
npm start

# 3b. …or chat in the terminal
npm run cli

# Optional: scripted real conversation (books one appointment and one flower order)
npm run e2e
```

No `npm install` step is needed.

## What it can do

| Concierge (router) | Clinic Agent | Florist Agent |
| --- | --- | --- |
| Greets the customer and hands off to the right specialist | Matches symptoms to a specialty, finds doctors, finds the earliest slots, checks a doctor's day, books, reschedules, cancels, lists appointments | Recommends bouquets by occasion and budget, checks delivery windows, places, cancels and lists orders |

**Enforced in code, whatever the model says:**
- no past dates, booking horizon (60 days for clinic, 30 for flowers)
- doctor working days and hours, 30-minute slots, no double booking, no two appointments for the same patient at the same time
- flower delivery needs 2 hours' notice, 5 orders per delivery window, delivery fee with a free-delivery threshold
- cancelling or rescheduling needs the booking ID **and** the phone number used to book

**Agent behaviour (prompts):**
- asks for all missing details in one message
- summarises the booking and waits for an explicit "yes" before booking
- never invents IDs, times or prices
- when a rule check fails, recovers with alternatives

**Safety:** an emergency guardrail catches messages like "can't breathe" or "suicidal" before any model call and replies with emergency guidance. The agents never diagnose.

**Free-tier friendly:**
- picks the newest stable `gemini-*-flash` model automatically
- falls back to another model when one is unavailable or out of quota
- retries 429 responses after the server's `retryDelay`
- trims history to stay within limits
- the guardrail costs no extra API calls

## API

```
POST /api/chat   {"session_id":"abc","message":"Book a dentist tomorrow"}
  → {"reply":"…","agent":"Clinic Agent","tools":["find_earliest_slots"],"events":[…],"blocked":false,"model":"gemini-…"}
POST /api/reset  {"session_id":"abc"}
GET  /api/health
```

## Project layout

```
prompts/            agent instructions (edit to change behaviour)
src/agents.js       agent + tool definitions (Concierge, Clinic, Florist)
src/runtime.js      agent loop: Gemini function calling + handoffs
src/gemini.js       Gemini REST client (model auto-pick, retries)
src/clinic.js       clinic booking rules
src/florist.js      florist booking rules
src/safety.js       emergency guardrail
src/assistant.js    BookingAssistant.chat(), used by server.js and cli.js
src/store.js        JSON database + seed data (data/db.json)
src/sessions.js     conversation memory (data/sessions/)
test/               27 tests, run offline (fake model, fake fetch, real HTTP server)
.claude/            Claude Code commands (/add-tool, /add-domain, /run-agent, /test-agent) and skills
CLAUDE.md           architecture + rules for anyone (or Claude) extending this
```

## Configuration (`.env`)

| Variable | Default | Notes |
| --- | --- | --- |
| `GEMINI_API_KEY` | none | **Required.** Free key from AI Studio. |
| `GEMINI_MODEL` | auto | e.g. `gemini-2.5-flash-lite` for the highest free limits |
| `PORT` | 3000 | |
| `CURRENCY` | USD | Label shown with prices |
| `EMERGENCY_NUMBER`, `CRISIS_LINE` | generic | Set for your country |
| `TZ` | system | Time zone for "today", clinic hours and delivery windows, e.g. `Asia/Kolkata` |
| `GEMINI_TIMEOUT_MS` | 30000 | Timeout for each Gemini request |
| `RATE_LIMIT_PER_MINUTE` | 20 | Chat requests per client IP per minute |
| `TRUST_PROXY` | 0 | Set `1` behind nginx or a load balancer so the rate limit sees real client IPs |
| `DEBUG` | 0 | `1` prints tool arguments and results |

## Production hardening already in place
- **Security:** security headers (CSP, nosniff, frame-deny); message text is HTML-escaped in the UI; session IDs are validated (no path traversal) and generated with a crypto RNG; 16 KB request body limit; error responses never expose internal details.
- **Reliability:**
  - Gemini calls time out, and network errors and 429/5xx responses are retried.
  - A failed turn is rolled back, so conversation history is never corrupted.
  - Turns are processed one at a time per session.
  - Files are written atomically.
  - The server shuts down gracefully on SIGTERM and SIGINT.
- **Abuse and cost control:** a per-IP rate limit protects your API quota; history is trimmed; at most 500 sessions are cached in memory, and older ones reload from disk.
- **Secrets:** the key is sent only in the `x-goog-api-key` header, never in URLs or logs, and `.env` is git-ignored.

## Before real production use
- The JSON store is meant for a single server process. For more than one instance, move `src/store.js` to Postgres or SQLite.
- Add authentication, such as an OTP sent to the phone number, before showing someone's bookings.
- Put the server behind HTTPS (nginx or Caddy) with `TRUST_PROXY=1`.
- Patient data goes to Google's API. Check your health-data compliance requirements, such as HIPAA or GDPR.
