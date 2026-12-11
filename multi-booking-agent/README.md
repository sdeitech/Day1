# Multi-Domain Booking Agent (MVP)

One chat agent that books **flowers** and **doctor appointments**, and can change, cancel or track them.

> **Test system.** All providers and payments are **mocks** (marked "TEST provider"). Nothing real is booked or charged.

The design docs are in [docs/](docs/).

## Run it

You need Docker with Compose.

```bash
cd multi-booking-agent
cp .env.example .env        # optional; the defaults work for local use
docker compose up -d --build
```

Then open **http://localhost:5180**. Sign in with any name.

| Service | What it does | Address |
|---|---|---|
| `web` | React UI (nginx) | http://localhost:5180 |
| `api` | FastAPI backend | http://localhost:8000 (`/healthz`) |
| `worker` | Runs the LangGraph agent and reconciliation jobs | – |
| `db` | PostgreSQL 16 (not exposed to the host) | – |
| `migrate` | Runs Alembic and sets up the LangGraph checkpoint tables, then exits | – |

Stop it with `docker compose down`. Add `-v` to also delete the database.

## AI mode

- **No API key:** the agent runs in **offline keyword mode**. The header shows this. It understands simple sentences and asks for missing details one at a time.
- **With Claude:** put `ANTHROPIC_API_KEY=...` in `.env` (keys are at console.anthropic.com). Then run `docker compose up -d`. Never commit `.env`. The header shows "AI: Claude". The model is set by `LLM_MODEL` (default `claude-opus-5-5`).

If Claude fails during a turn, the agent falls back to the offline parser and says so in the reply.

## Things to try

- `Send 12 red roses to Priya tomorrow`, then answer the questions, pick an option, and press **Confirm**.
- `Book a cardiologist next Monday in Bengaluru`
- In **My bookings**: Track, Change address (flowers), Reschedule (doctor), Cancel.
- **Test tools → provider faults:** make the next provider call fail. Examples: `timeout_after_commit` shows reconciliation; `price_change` shows that a new confirmation is needed.

## Safety rules the code enforces

- A booking is made only after **Confirm** on a confirmation card. That card is tied to the exact details by a hash. Typing "yes" in chat does not book anything.
- Each approval needs an `Idempotency-Key`. Pressing Confirm twice books once.
- A booking is shown as **Confirmed** only after the provider record is read back and matches. The database enforces this.
- If a provider call times out, the booking goes to reconciliation. It is never retried blindly. If it is still unclear, it is marked **Needs attention**.
- The doctor flow is administrative only. It gives no medical advice.

## Tests

```bash
docker compose run --rm --no-deps api pytest -q
```

The tests use a separate `booking_test` database, the offline parser and the mock providers.

## Differences from the spec (MVP)

- psycopg with raw SQL, not the SQLAlchemy ORM. SQLAlchemy is used only by Alembic.
- Each user action is one graph turn (event-driven), not LangGraph `interrupt()`.
- All tables are in the `public` schema. Mock provider data is in the `mock_providers` schema.
- Dev login only (name → JWT). No real identity provider.
- Not built yet: browser end-to-end tests, provider webhooks, admin UI, rate limiting, row-level security.
- The mock payment token is stored as plain text. It is a fake token; real tokens would need encryption.
- The Claude path has not been tested end to end yet (no API key was available).
