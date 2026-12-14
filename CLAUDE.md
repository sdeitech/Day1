# Hotel & Restaurant Booking Agent: project instructions

An AI booking assistant for a hotel that books **rooms** and runs its own **restaurant** (table reservations).
It is written in Node.js 20+ with **zero npm dependencies** and runs on a **Google Gemini API key (free tier works)**.

## Architecture

```
guest ─► Assistant (src/assistant.js)
           ├─ guardrail 1: card numbers removed before the AI sees them (src/safety.js)
           ├─ guardrail 2: emergencies get a fixed reply, no AI call (src/safety.js)
           ▼
         Agent runtime (src/runtime.js): Gemini function-calling loop
           │
   ┌───────┼─────────────────┐
   ▼       ▼                 ▼
Front Desk ─► Rooms Agent ◄─► Dining Agent          agents defined in src/agents.js
(routes)     tools: src/hotel.js   tools: src/restaurant.js
                     └──── transactional JSON store (src/store.js → data/db.json)
```

Three layers:
- **Intelligence** (`prompts/*.md` + Gemini) understands the request, picks the tools and talks to the guest.
- **Execution** (`runtime.js`, `agents.js`, `gemini.js`, `assistant.js`) runs the tools, handles handoffs, retries and session memory.
- **Deterministic** (`hotel.js`, `restaurant.js`, `safety.js`) holds every booking and pricing rule. No AI in here, and fully tested.

## Commands

| Task | Command |
| --- | --- |
| Web UI + API on :3000 | `npm start` |
| Terminal chat | `npm run cli` |
| Tests (no API key needed) | `npm test` |
| Live end-to-end (uses your key) | `npm run e2e` |

## Rules for changing this project

1. **Never add an npm dependency** unless the user asks. Use built-ins only.
2. **Booking and pricing rules live in services, never in prompts.** That covers inventory, nightly and weekend rates, tax, cancellation fees, table allocation, deposits and opening hours. The AI must never calculate a price.
3. **Services take `now`**, so tests are deterministic.
4. **Every write goes through `store.transact()`**, so a failed disk write never leaves a half-applied booking.
5. **Every tool that writes has a `summarize()`**, so if the model fails after a booking, the guest still gets the ID (no retry → no double booking).
6. **Every new tool needs** a JSON schema in `src/agents.js`, a service function, and tests.
7. **Identity:** lookups and cancellations need phone **and** surname. Never return bookings by phone alone.
8. **Confirm before booking:** the agent summarises the details and waits for an explicit "yes".
9. **Never accept card details.** `safety.js` redacts them, and prompts say payment is at the hotel.
10. **Free-tier friendly:** no extra model calls per turn. Guardrails are deterministic.
11. Run `npm test` after every change. All tests must pass.

## Files

- `prompts/front-desk.md`, `prompts/rooms.md`, `prompts/dining.md`: agent instructions. Placeholders: `{{today}}`, `{{weekday}}`, `{{tomorrow}}`, `{{time}}`, `{{customer}}`, `{{currency}}`.
- `src/config.js`: env + business constants (tax, hours, deposits, horizons).
- `src/common.js`: `BookingError`, dates, phone normalisation, ids.
- `src/store.js`: seed data (rooms, tables, menu) + transactional JSON store.
- `src/hotel.js` / `src/restaurant.js`: booking services.
- `src/safety.js`: card redaction (Luhn) + emergency detection.
- `src/gemini.js`: Gemini REST client (model auto-pick, quota fallback, retries, deadline).
- `src/runtime.js`: agent loop (tools, handoffs, safe completion after writes).
- `src/sessions.js`, `src/assistant.js`: memory, per-session locking, rollback.
- `server.js`, `cli.js`, `public/index.html`: interfaces.
