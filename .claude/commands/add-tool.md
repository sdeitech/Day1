---
description: Add a new tool to the Rooms or Dining agent (service + schema + test)
argument-hint: <rooms|dining> <what the tool should do>
---

Add a new agent tool: $ARGUMENTS

Follow the `booking-agent-dev` skill and CLAUDE.md. Steps:

1. Add the business logic as an exported function in `src/hotel.js` or `src/restaurant.js`.
   - Signature: `(store, args, now = new Date())`. Throw `BookingError` with a guest-friendly message for rule violations.
   - Writes MUST use `store.transact((data) => { ... })`.
2. Register the tool in `src/agents.js` (`roomTools` or `diningTools`). Give it a snake_case name, a clear description, and a JSON schema with `required`. If it writes data, add `summarize(result)`.
3. If the agent needs guidance on when to use it, add one line to the matching `prompts/*.md`.
4. Add tests covering success and every `BookingError` branch, with a fixed `now`.
5. Run `npm test`.
