---
name: booking-agent-dev
description: How to extend or debug this Node.js multi-agent hotel assistant (Front Desk → Rooms/Dining agents on Gemini). Use when adding tools, agents, booking or pricing rules or prompts, or when an agent misbehaves (wrong tool, invented prices, missed handoff, double booking).
---

# Building on the hotel booking agent

## Mental model
- **Agent** = `{ name, description, instructions(ctx), tools[], handoffs[] }` (`src/runtime.js`).
- **Turn loop** (`runTurn`): sends the history, prompt and tools to Gemini. Then:
  - On `functionCall`s it runs the handlers and appends `functionResponse`s (max `maxSteps`).
  - On a `transfer_to_*` call it switches agent and keeps the same history.
  - On text, that text is the reply.
- **Safe completion:** if Gemini fails *after* a write tool succeeded, the turn ends with the tool's `summarize()` text instead of an error. The guest sees the booking ID and doesn't retry.
- The **model's raw `content` is stored unchanged**, which keeps Gemini `thoughtSignature`s intact.

## Adding a tool
```js
defineTool({
  name: 'book_spa',
  description: 'What it does. ONLY call after explicit confirmation.',
  parameters: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['date'] },
  handler: (args, ctx) => spa.book(store, args, now()),          // service throws BookingError on rule violations
  summarize: (r) => `✅ Spa booked: ${r.booking_id}`,             // required for tools that write
});
```

## Debugging checklist
| Symptom | Fix |
| --- | --- |
| Model quotes a price itself | Prompt rule 1: prices come only from tool results. Check that the tool returns `price`. |
| No handoff | The target agent's `description` must say clearly what it handles. Check the Front Desk routing lines. |
| Books without asking | Check the "Confirm before booking" rule in the prompt. |
| Wrong dates | The prompt gets `{{today}}` and `{{tomorrow}}`. The service rejects past dates and dates beyond the horizon. |
| 429 errors | Free tier. The client retries and switches models. `GEMINI_MODEL=gemini-2.5-flash-lite` has higher limits. |
| 400 errors about function responses | The history was corrupted. Delete `data/sessions/<id>.json`. |

Use `DEBUG=1 npm run cli` to print every tool call with its arguments and result.
