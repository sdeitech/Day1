---
description: Add a new tool to the Clinic or Florist agent (service + schema + test)
argument-hint: <clinic|florist> <what the tool should do>
---

Add a new agent tool: $ARGUMENTS

Follow the `booking-agent-dev` skill and CLAUDE.md. Steps:

1. Add the business logic as an exported function in `src/clinic.js` or `src/florist.js`.
   - Signature: `(store, args, now = new Date())`. Throw `BookingError` with a customer-friendly message for rule violations. Call `store.save()` after writes.
2. Register the tool in `src/agents.js` (in `clinicTools` or `floristTools`). Give it a snake_case name, a clear description, and a JSON schema with `required`.
3. If the agent needs guidance on when to use it, add one line to the matching `prompts/*.md`.
4. Add tests in `test/` covering the success path and every `BookingError` branch, using a fixed `now`.
5. Run `npm test` and make sure everything passes.
