# PRJ-1: booking and scheduling agent

One chat assistant that books, cancels and moves clinic appointments, and orders or cancels flowers.
The model proposes. Plain code decides: every tool call passes a guardrail gate before it runs.
All data is made up and held in memory. Nothing real is stored and no payment is ever taken.

## Folders

```
PRJ-1-booking-and-scheduling/
  backend/    Node server (Express). The agent, the gate, the tools, the data, 124 tests.
  frontend/   React app (Vite). The screens and the chat. Talks only to the backend.
```

They are two separate apps with their own `package.json`. Run both.

## Run it

Two terminals.

```bash
# 1. backend, http://127.0.0.1:3070
cd backend
npm install
npm start
```

```bash
# 2. frontend, http://127.0.0.1:5173  (open this one)
cd frontend
npm install
npm run dev
```

The frontend forwards `/api`, `/chat`, `/sessions`, `/dev` and `/health` to the backend on port 3070, so the browser only talks to one address. To use another backend address, start the frontend with `API_URL=http://127.0.0.1:PORT`.

Tests: `npm test` in `backend/` (124, no key, no network) and `npm test` in `frontend/` (45).

To serve everything from the backend alone, run `npm run build` in `frontend/`, then open http://127.0.0.1:3070/.

## Is it a real AI agent? It depends on the key

The agent runs on one of two brains behind the same interface. Everything else is identical: the gate, the limits, the confirmations and the audit log.

| | Real model | Built-in engine |
|---|---|---|
| Runs when | A sign-in or key for **your own** Anthropic account exists | There is none (the default until you add one) |
| Reads what the person means | The Claude model | Plain word rules |
| Words replies to questions | The Claude model, from facts that code hands it | Fixed wording |
| Dates, prices, booking, ordering | Code | Code |

The server prints which one it started with: "(built-in conversation engine)" or the model name.

**To turn on the real model**, use either of these. The model name is `ANTHROPIC_MODEL`, default `claude-opus-5-5`.

1. Browser sign-in: run `ant auth login`, then restart the backend. This uses a Claude Console account (console.anthropic.com), which is separate from claude.ai.
2. A key: create one in the Console under Settings, API keys. Copy `backend/.env.example` to `backend/.env` and put it after `ANTHROPIC_API_KEY=`.

The key stays on the server. The browser never sees it. `.env` is in `.gitignore`. Never put a key in `frontend/`.

## Safety rules for this project

- No payment of any kind. The hosted-payment step is this app's own stand-in page (`/pay/:ref`) that asks for no card. The server refuses to start if `PAYMENT_BASE_URL` points anywhere except this app or a reserved example address.
- The only secret it ever reads is your own Anthropic key. No payment-provider key, no key from any other project. `backend/test/safety.test.js` fails if the code names a payment provider or another project, reads a setting that is not on its short list, or lists a payment, database or cloud-provider library.

## The screens

| Page | What it does |
|---|---|
| Home | Two entry points. |
| Clinic | Pick a visit type and a clinician, then a free half-hour on a Monday to Friday grid. A chosen time is held for five minutes. Appointments can be moved or cancelled. |
| Flowers | Browse by occasion. Four steps: details, review (price held 15 minutes), pay on the stand-in page, done. Orders can be cancelled until the day before delivery. |
| My bookings | Appointments, orders and the messages sent, whether they came from the screens or the chat. |
| Assistant (every page) | Typed chat only. There are no buttons inside it. The person types what they want, answers in words ("the second one", "yes"), and the payment link is a link in the reply. |

Sign-in is a demo menu in the header (Alex Morgan or Sam Rivera). A second person sees none of the first person's data.

## Backend routes

Demo sign-in is a header, `x-session-token: demo-token-1` (or `demo-token-2`). Replace it with real token checks before anything real.

| Route | Purpose |
|---|---|
| `POST /chat` | `{ sessionId?, message, page? }`. Returns the reply and a `status`: `reply`, `confirm`, `done`, `handoff`, `declined` or `signin`. |
| `GET /sessions/:id`, `GET /sessions/:id/audit` | The session's tasks and its audit rows. |
| `/api/clinic/*`, `/api/shop/*`, `/api/me`, `/api/inbox` | The same tools behind the screens, with the same rules. |
| `GET /dev/info`, `GET /dev/payment/:ref`, `POST /dev/pay`, `GET /pay/:ref` | Demo helpers and the stand-in payment page. |

Refusals are JSON with a code: 404 not found, 409 refused, 410 hold or quote expired, 422 needs staff (an order above $150).

## Where things are

| Step | File in `backend/src/` |
|---|---|
| Emergency wording check, before anything | `agent/emergency.js` |
| Understand the intent (one model call, fixed answer shape) | `agent/llm.js`, `agent/schemas.js` |
| Route by intent and confidence, one question, hand off | `agent/agent.js` |
| The gate on every plan and tool call | `agent/gate.js` |
| The loop: next call, gate, run, verify, pause for a yes | `agent/loop.js` |
| Typed words: yes or no, dates, products | `agent/nlu.js` |
| Answers to questions, built from the data | `agent/knowledge.js` |
| The built-in engine | `agent/localBrain.js` |
| Tools, one file per lane | `tools/` |
| Limits and thresholds | `config.js` |
| Audit (append-only, personal text redacted) | `audit.js` |

The gate enforces these in code, not in a prompt: a tool outside the lane is refused; inputs must match a strict schema, so a model cannot pass a patient id; identity comes from the session; booking, cancelling, moving and ordering need a stored yes for that exact action; per-task limits on calls (12), time (60 seconds), replans, questions and failed steps; orders above $150 go to staff; a failed result is never reported as success.

## Not done, on purpose

- **No live model run yet.** The real-model path is tested for the requests it sends, but it has not been run against the API, because that needs your credentials.
- Server-side refusal fallbacks are not enabled. A refusal is handed to staff.
- Sessions, holds, quotes and orders live in memory and vanish on restart.
- Sign-in is a demo menu. Sending is simulated: messages go to an outbox list.
- The emergency word list and the cancellation, payment and medical wording are drafts. A clinician and the owner must approve them.
- Clinic data is health information. Before real patient data goes near this, every vendor in the chain, the model provider included, needs a signed data agreement.
