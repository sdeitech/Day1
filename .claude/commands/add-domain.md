---
description: Add a whole new booking domain (e.g. salon, restaurant) as a new specialist agent
argument-hint: <domain name and what can be booked>
---

Add a new booking domain: $ARGUMENTS

Follow the `booking-agent-dev` skill. Steps:

1. **Data:** add seed data and an empty bookings array in `src/store.js` (`seedData()`), and refresh the seed on load like `doctors` and `products`.
2. **Service:** create `src/<domain>.js` with pure functions: browse/search, availability, book, cancel, list-by-phone. Every function takes `(store, args, now)` and throws `BookingError`.
3. **Prompt:** create `prompts/<domain>.md` based on `prompts/florist.md`. Keep the same rules: tools before facts, ask for missing details in one message, confirm before booking, return the booking ID.
4. **Agent:** in `src/agents.js`, define the tools and the agent, add it to the Concierge's `handoffs`, and add cross-handoffs from the other specialists.
5. **Concierge:** add a routing line for the new domain to `prompts/concierge.md`.
6. **Tests:** add `test/<domain>.test.js`, and extend `test/runtime.test.js` with a handoff to the new agent.
7. Run `npm test`.
