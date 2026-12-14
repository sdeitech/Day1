---
description: Add a new booking domain (e.g. spa, airport transfer) as a new specialist agent
argument-hint: <domain name and what can be booked>
---

Add a new booking domain: $ARGUMENTS

Follow the `booking-agent-dev` skill. Steps:

1. **Data:** add seed data to `src/store.js` and a bookings array to the Store (constructor + `#write`).
2. **Service:** create `src/<domain>.js` with pure functions: info, availability, book, cancel (phone + surname), list (phone + surname). Writes go through `store.transact`.
3. **Prompt:** create `prompts/<domain>.md` from `prompts/dining.md`. Keep the rules: tools before facts, ask once for missing details, confirm before booking, never accept card details.
4. **Agent:** define tools (with `summarize` on writes) and the agent in `src/agents.js`. Add it to the Front Desk handoffs and add cross-handoffs.
5. **Front Desk:** add a routing line for the new domain to `prompts/front-desk.md`.
6. **Tests:** add `test/<domain>.test.js`, and extend `test/agent.test.js` with a handoff to the new agent.
7. Run `npm test`.
