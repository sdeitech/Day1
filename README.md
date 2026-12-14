# Hotel & Restaurant Booking Agent

A multi-agent AI assistant for a hotel that books **rooms** and reserves **restaurant tables**. It runs on Node.js 20+ with **zero npm dependencies** and works with a **free Google Gemini API key**.

## Run it

```bash
cp .env.example .env        # then paste your free key from https://aistudio.google.com/apikey
npm test                    # 36 tests, no key needed
npm start                   # web chat → http://localhost:3000
npm run cli                 # or chat in the terminal
npm run e2e                 # optional: real conversation that books a room + a dinner table
```

No `npm install` step is needed.

## The three agents

| Front Desk | Rooms Agent | Dining Agent |
| --- | --- | --- |
| Greets the guest and hands off to the right specialist | Room types, availability, exact prices (weekend rates + tax), booking, cancellation with fee rules, listing stays | Hours and menu, free lunch and dinner times, table reservations, deposits for big groups, allergy alerts, cancellations |

Example: *"A room for 2 this weekend, and dinner on Friday at 8. I'm allergic to peanuts."*
1. The Front Desk hands off to the Rooms Agent, which checks availability and books after the guest says "yes".
2. The Rooms Agent hands off to the Dining Agent, which reuses the guest's name and phone.
3. The Dining Agent reserves the table, and the kitchen gets an alert about the allergy.

## Deterministic vs AI vs agentic

| Layer | What it does here | Where |
| --- | --- | --- |
| **AI** | Understands "this weekend" or "dinner for my parents", recommends the best room, writes replies | `prompts/*.md` + Gemini |
| **Agentic** | Picks tools, hands off between agents, asks for missing details, confirms, recovers from rule errors | `src/runtime.js`, `src/agents.js` |
| **Deterministic** | Inventory per night, weekend rates, 12% tax, cancellation fees, table allocation, opening hours, deposits, allergy flags, card redaction | `src/hotel.js`, `src/restaurant.js`, `src/safety.js` |

The AI never calculates a price or decides availability. It only passes on what the code returns.

## Business rules (enforced in code)

**Rooms**
- 4 room types with a set number of rooms each.
- A room type is available only if it's free on **every** night of the stay.
- Friday and Saturday nights use the weekend rate, and 12% tax is added.
- Stays are up to 14 nights, booked up to 180 days ahead.
- Same-day bookings close at 22:00.
- Cancellation is free until 48 hours before check-in. After that, the first night is charged.
- The same phone can't book overlapping dates for the same room type.

**Tables**
- Lunch seatings 12:00–14:00 and dinner seatings 18:00–21:30, every 30 minutes. Closed on Mondays.
- A table is held for 90 minutes, or 120 minutes for parties of 6 or more.
- Each party gets the smallest table that fits, wasting at most 2 seats.
- Parties of 6+ pay a deposit of 10 per person, refunded if they cancel at least 2 hours ahead.
- Bookings need 60 minutes' notice. Online bookings take up to 8 people.
- Allergy and dietary notes set a `kitchen_alert` flag automatically.

**Identity:** looking up or cancelling a booking needs the phone number **and** the surname.

## Safety and production hardening
- **Card numbers never reach the AI.** A Luhn check finds them, and they're removed before the message is stored or sent.
- **Emergencies** (someone collapsed, fire, gas leak…) get a fixed emergency reply without calling the AI.
- **No double booking on retries.** If the AI fails after a booking is saved, the guest still gets a confirmation with the booking ID, so they don't book again.
- **Transactional store.** Changes are written to disk first, so a failed write never leaves a half-made booking.
- **Gemini client:**
  - per-request timeout and a 90-second limit per turn;
  - retries with the server's `retryDelay`;
  - switches model when one runs out of quota (including daily quota);
  - Google's raw error text is never shown to users.
- **Server:**
  - security headers (CSP, nosniff, frame-deny);
  - accepts JSON requests only, with a 16 KB limit;
  - per-IP rate limit that can't be bypassed with a spoofed `X-Forwarded-For`;
  - listens only on `127.0.0.1` by default;
  - shuts down gracefully;
  - processes one turn at a time per session, and resetting a conversation really deletes it.

## API

```
POST /api/chat   {"session_id":"abc","message":"Room for 2 this weekend"}
  → {"reply":"…","agent":"Rooms Agent","tools":["search_rooms"],"events":[…],"blocked":false,"redacted":false,"model":"gemini-…"}
POST /api/reset  {"session_id":"abc"}
GET  /api/health
```

## Before real production use
- Phone and surname are a weak identity check. Add an OTP sent to the phone before showing or cancelling bookings.
- The JSON store works for one server process. For more instances, use SQLite or Postgres (keep the `transact()` API).
- Use HTTPS (nginx or Caddy) with `HOST=0.0.0.0` and `TRUST_PROXY=1`.
- Guest data goes to Google's API. Check your privacy requirements (e.g. GDPR).
