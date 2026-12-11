# Booking Agent: project instructions

An AI booking assistant for two businesses, a **clinic** (doctor appointments) and a **flower shop** (bouquet delivery).
It is written in Node.js 20+ with **zero npm dependencies** and runs on a **Google Gemini API key (free tier works)**.

## Architecture

```
user ──► Assistant (src/assistant.js) ── emergency check (src/safety.js) ──► fixed safety reply
              │
              ▼
        Agent runtime (src/runtime.js): Gemini function-calling loop
              │
   ┌──────────┼───────────────┐
   ▼          ▼               ▼
Concierge ─► Clinic Agent ◄─► Florist Agent        agents defined in src/agents.js
(routes)     tools: src/clinic.js   tools: src/florist.js
                     └──────── JSON store (src/store.js → data/db.json)
```

- **Agents** = system prompt (`prompts/*.md`) + tools + handoffs. Handoffs are tools named `transfer_to_<agent>`.
- **Tools** are JSON-schema function declarations whose handlers call the service layer.
- **Services** (`clinic.js`, `florist.js`) hold all business rules. They have no AI code, are pure and synchronous, take `now` as a parameter, and throw `BookingError` for rule violations. The runtime returns these errors to the model as `{ ok: false, error }` so it can recover.
- **Sessions** (`src/sessions.js`) keep the Gemini history, active agent and known customer details in `data/sessions/<id>.json`.
- **Gemini client** (`src/gemini.js`) makes REST calls through `fetch`. It auto-selects the newest stable `gemini-*-flash` model, falls back to another model when one is unavailable or out of quota, and retries 429/5xx responses using the server's `retryDelay`.

## Commands

| Task | Command |
| --- | --- |
| Web UI + API on :3000 | `npm start` |
| Terminal chat | `npm run cli` |
| Tests (no API key needed) | `npm test` |

Configuration comes from `.env` (copy `.env.example`). `GEMINI_API_KEY` is required to chat. Get a free key at https://aistudio.google.com/apikey.

## Rules for changing this project

1. **Never add an npm dependency** unless the user asks. Use built-ins only: `fetch`, `node:http`, `node:test`, `node:fs`, `node:crypto`.
2. **Business rules live in services, never in prompts.** Prompts guide behaviour. Code enforces the rules: no past dates, no double booking, working hours, delivery lead time, capacity.
3. **Services take `now`**, so tests are deterministic. Never call `new Date()` inside a rule without a `now` parameter.
4. **Every new tool needs** a JSON schema in `src/agents.js`, a service function, and a test in `test/`.
5. **Tool names and arguments use snake_case**, and the handler receives the args object unchanged.
6. **Never let the model invent IDs, times or prices.** Prompts must tell it to call a tool first.
7. **Bookings must be confirmed.** The agent summarises the details and waits for an explicit "yes" before calling a booking tool.
8. **Safety:** keep `src/safety.js` keyword checks before any model call. Never give a diagnosis. Emergencies go to emergency services, not to a booking.
9. **Free-tier friendly:** keep history trimmed (`MAX_HISTORY`) and avoid extra model calls per turn. No LLM-based guardrail calls.
10. Run `npm test` after every change. All tests must pass.

## Files

- `prompts/concierge.md`, `prompts/clinic.md`, `prompts/florist.md`: agent instructions. Placeholders: `{{today}}`, `{{weekday}}`, `{{time}}`, `{{customer}}`, `{{currency}}`.
- `src/config.js`: env + constants.
- `src/common.js`: `BookingError`, date/time/phone parsing, ids.
- `src/store.js`: JSON-file database + seed data (doctors, flower catalog).
- `src/clinic.js` / `src/florist.js`: booking services.
- `src/safety.js`: emergency detection + reply text.
- `src/gemini.js`: Gemini REST client.
- `src/runtime.js`: agent loop (tools + handoffs).
- `src/agents.js`: agent + tool definitions.
- `src/sessions.js`: session persistence.
- `src/assistant.js`: public `BookingAssistant.chat()` used by server and CLI.
- `server.js`, `cli.js`, `public/index.html`: interfaces.
