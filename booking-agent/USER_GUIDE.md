# User Guide — Multi-Domain Booking Agent

> **This is a TEST SYSTEM.** Every flower shop, doctor, appointment and payment in it is a
> mock labelled **TEST PROVIDER**. Nothing is really booked, delivered or charged. No real
> payment details are ever collected or stored.

This guide is for running and using the app. For architecture, API reference and design
decisions, see [README.md](README.md).

---

## 1. What you need

| Requirement | Check it with |
|---|---|
| Docker Engine 24+ | `docker --version` |
| Docker Compose v2 | `docker compose version` |

Nothing else. Python, Node and PostgreSQL all run inside containers — you do not need them
installed on your machine.

---

## 2. Start it

From the `booking-agent/` folder:

```bash
cp .env.example .env        # only the first time
docker compose up -d --build
```

The first build takes a few minutes. Afterwards it starts in seconds.

Startup is automatic and ordered: the database comes up, migrations run to completion, then
the API, the background worker and the web UI start. You do not run any migration command
yourself.

### Check it came up

```bash
docker compose ps
```

You want `db`, `api` and `web` showing **healthy**, and `worker` showing **Up**.

```bash
curl http://localhost:8000/healthz
```

Expected:

```json
{"status":"ok","database":"ok","ai_mode":"offline","version":"1.0.0","test_system":true}
```

`ai_mode` reads `offline`, `groq` or `claude` depending on whether you supplied an API key
(see section 8).

### Where things live

| What | URL |
|---|---|
| **The app — start here** | http://localhost:5180 |
| API (Swagger docs) | http://localhost:8000/docs |
| Health check | http://localhost:8000/healthz |

### Stop it

```bash
docker compose down        # stop, keep the database
docker compose down -v     # stop and erase all data for a fresh start
```

---

## 3. Log in

Open http://localhost:5180 and type any display name — "Priya", "test", anything.

There is **no password**. This is deliberate: it is a dev-only login so you can try the
system without account setup, and so you can open a second browser profile under a different
name to confirm users cannot see each other's bookings. Do not deploy this as-is.

---

## 4. Book flowers

Type into the chat, in your own words. For example:

```
Send 12 red roses to Priya tomorrow
```

The agent pulls out what it can — flower type, quantity, recipient, date — and then asks for
whatever is still missing, **one question at a time**. You will be asked for a delivery
address.

Then it shows you mock products with prices and you pick one (click an option or type it).

### The confirmation card

Once everything is collected you get a **confirmation card** listing the item, quantity,
recipient, address, date and total price.

**Nothing is booked until you click the Confirm button on that card.**

Try typing `yes`, `confirm`, or `go ahead` instead. The agent will refuse and point you back
at the button. This is the system's most important safety rule: a sentence can be
misunderstood, a button click cannot. Approval is a UI action, never a chat message.

Click **Confirm** and you get a booking ID like `TP-FLO-A1B2C3`. The system only reports
"Confirmed" after it has read the record back from the provider and checked the amount
matches.

---

## 5. Book a doctor appointment

```
I need a dermatologist in Pune next Monday
```

Same shape: missing details are asked for one at a time, then you see mock doctors with
their fee and available slots, then a confirmation card, then **Confirm**.

> **Note:** this workflow is strictly administrative — scheduling only. The agent will not
> give medical advice, a diagnosis, or a treatment recommendation, and will say so if asked.

---

## 6. Manage your bookings

Open **My Bookings** in the header, or just ask in the chat.

| What you want | Say this | Or |
|---|---|---|
| See a booking's progress | `track TP-FLO-A1B2C3` | Open My Bookings |
| Change a delivery address | `change the address for TP-FLO-A1B2C3` | "Change address" button |
| Move an appointment | `reschedule TP-DOC-X9Y8Z7` | "Reschedule" button |
| Cancel | `cancel TP-FLO-A1B2C3` | "Cancel" button |

### What the status badges mean

| Status | Meaning |
|---|---|
| **Pending confirmation** | The card is waiting for you. Nothing has been placed. |
| **Confirming** | The request is with the provider right now. |
| **Confirmed** | Placed *and* verified by reading the provider's own record back. |
| **Needs attention** | We could not verify what happened. A human should look. Never assumed either way. |
| **Cancelled** | Cancelled, and the provider confirmed it. |
| **Failed** | Nothing was placed and nothing was charged. |

**Needs attention** is a deliberate outcome, not a bug. If the system cannot prove whether a
booking exists, it says so rather than guessing — guessing is how people end up double-booked
or silently un-booked.

---

## 7. Test Tools — making things go wrong on purpose

The **Test Tools** panel lets you force a failure before your next action, so you can watch
the system recover. Each one fires once, then resets.

| Scenario | What you will see |
|---|---|
| **Timeout before commit** | Confirm returns "in progress". The provider has no record, so the background worker marks it **Failed** after ~30 seconds. Nothing placed, nothing charged. |
| **Timeout after commit** | The provider *did* save it but the answer was lost. The system finds the record by its idempotency key and **adopts** it — rather than retrying and creating a second booking. |
| **Price change** | Confirm is refused with "the price changed". You get a **new card at the new price**. The old card's approval is dead — you approved a different number. |
| **Verification failure** | The booking cannot be verified, so it goes to **Needs attention** instead of being claimed as confirmed. |
| **Cancellation failure** | The cancel is refused and the booking is left exactly as it was, intact. Retry and it cancels cleanly. |
| **Rescheduling failure** | The same, for appointments: the original slot is kept. |

**Try the duplicate test by hand:** click Confirm twice, fast. You get one booking and one
booking ID. Every approval carries an idempotency key, so a repeat is recognised as the same
request rather than treated as a second one.

---

## 8. AI mode vs. Offline mode

The header shows which one is active.

- **Offline mode** — a built-in keyword parser. No API key needed. Every booking feature
  works; the language understanding is simply more literal, so phrase things plainly.
- **AI mode** — a Claude or Groq model reads the message. More natural phrasing works.

To turn on AI mode, put a key in `.env` and restart:

```bash
# one of these
ANTHROPIC_API_KEY=sk-ant-...
GROQ_API_KEY=gsk_...

docker compose up -d
```

If the model is unreachable mid-conversation, the system falls back to the offline parser
for that message and tells you in the chat — it does not fail the turn.

> The Groq key originally supplied with this project is rejected by Groq
> (`invalid_api_key`), so the app runs in **offline mode** unless you supply a working key.

**Your API key never leaves the backend.** It is not sent to the browser and it is scrubbed
from logs.

---

## 9. Running the tests

```bash
# Backend — 104 tests, against a separate booking_test database
docker compose exec api pytest -q

# End-to-end against the running stack — 45 checks
python3 scripts/smoke_test.py

# Frontend — 32 tests (needs Node 20+ locally)
cd frontend && npm install && npm test
```

The backend suite is hermetic: it clears any API keys first, so no test ever calls a real
model provider.

---

## 10. If something goes wrong

**Port already in use** — something else is on 5180 or 8000. Find it with
`sudo lsof -i :5180`, or change the port mapping in `docker-compose.yml`.

**`web` or `api` not healthy** — read the logs:

```bash
docker compose logs api
docker compose logs web
```

**Database looks wrong, or you want a clean slate:**

```bash
docker compose down -v && docker compose up -d --build
```

This erases all bookings and re-seeds the mock catalogues from scratch.

**A booking is stuck in "Confirming"** — that is the worker's job. It runs every 10 seconds
and resolves after a 30-second grace period. Watch it work:

```bash
docker compose logs -f worker
```

**The agent is not understanding you** — check the header. In Offline mode, keep to plain
phrasing: *"send 12 red roses to Priya tomorrow"* rather than *"could you possibly arrange
something floral for my sister"*.

---

## 11. Limits you should know about

- Login has no password — dev only, not for deployment.
- Replies are not streamed; the agent answers in one piece.
- All times are server-local; there is no timezone handling.
- Doctor slot availability is modelled per user, not globally.
- Frontend tests are component-level with a mocked network; there is no browser automation.

---

**Reminder:** every provider, booking, appointment and payment token in this system is fake.
Nothing here reaches a real shop, a real clinic, or a real payment network.
