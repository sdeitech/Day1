---
name: booking-agent-dev
description: How to extend or debug this Node.js multi-agent booking assistant (Concierge → Clinic/Florist agents on Gemini). Use when adding tools, agents, booking rules or prompts, or when an agent misbehaves (wrong tool, invented data, missed handoff).
---

# Building on the booking agent

## Mental model
- **Agent** = `{ name, description, instructions(ctx), tools[], handoffs[] }` (see `src/runtime.js`).
- **Turn loop** (`runTurn`): it sends the history, system prompt and function declarations to Gemini. Then:
  - If Gemini returns `functionCall`s, the loop runs the handlers, appends `functionResponse` parts, and loops again (max `MAX_STEPS`).
  - If a call is a `transfer_to_*` handoff, the active agent switches and the same history continues.
  - If Gemini returns text, that text is the reply.
- The **model's raw `content` is stored unchanged** in history, which keeps Gemini `thoughtSignature`s intact. Never rebuild model parts by hand.

## Adding a tool
```js
// src/agents.js
defineTool({
  name: 'check_something',
  description: 'What it does and when to call it.',
  parameters: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['date'] },
  handler: (args, ctx) => clinic.checkSomething(store, args, now()),
});
```
- Handlers return plain JSON-serialisable objects. The runtime wraps them as `{ ok: true, result }`.
- Throw `BookingError('message for the customer')` for rule violations. The model sees `{ ok: false, error }` and recovers.
- Save customer name/phone into `ctx.customer` after successful bookings, so other agents can reuse them.

## Debugging checklist
| Symptom | Fix |
| --- | --- |
| Model invents times or IDs | Strengthen the tool description and prompt rule 1, and make sure the tool returns the data. |
| No handoff | The target agent's `description` must say clearly what it handles. Check the Concierge prompt routing lines. |
| Books without asking | Check the "Confirm before booking" rule in the prompt. |
| Wrong dates | The prompt gets `{{today}}` and `{{weekday}}`. The service rejects past dates and dates beyond the horizon. |
| 429 errors | Free-tier rate limit. The client retries automatically. Set `GEMINI_MODEL=gemini-2.5-flash-lite` for higher limits. |
| 400 "function response" errors | The history was corrupted. Delete `data/sessions/<id>.json`. The assistant rolls history back on failed turns. |

Use `DEBUG=1 npm run cli` to print every tool call and handoff.
