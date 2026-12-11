# Architecture

## Overview

```
 User ──► CLI / UI (main.py) ──► ClinicFlowerAgent (orchestrator.py)
                │  approval prompts ▲          │  messages.create (tools, system, history)
                ▼                   │          ▼
          Approver callback ◄── ToolExecutor ◄── Claude (claude-opus-5-5): plan, choose tools, summarize
                                    │
                                    ▼  validated + approved calls, retried on transient errors
                 ┌──────────────────┼───────────────────┐
           ClinicProvider     FlourishProvider     CommonProvider
           (mock_clinic)      (mock_flourish)      (location, clock, notify, prefs)
                                    ▲
                    mcp_server.py exposes the same ToolSpecs over MCP
```

There is no fixed conversation flow. Each turn, Claude sees the conversation, the tool catalogue and
the user's saved preferences, then decides what to do: answer, ask a question, or call tools. The
orchestrator only executes and reports.

## The agent loop (`agent/orchestrator.py`)

1. Append the user message to the conversation (short-term memory).
2. Call the Messages API with the system prompt, 20 tools, `output_config.effort`, adaptive
   thinking (summarized display), prompt caching, and server-side refusal fallbacks.
3. Append the assistant's full `content` unchanged (thinking, text and tool_use blocks).
4. Branch on `stop_reason`:
   - `tool_use`: run every tool call from that turn. Low-risk calls run **concurrently** in a thread
     pool; gated calls run one at a time behind an approval prompt. All results go back in **one**
     user message, in the model's order, with `is_error: true` on failures. Loop.
   - `pause_turn`: loop.
   - `max_tokens` with a truncated tool call: return a `truncated` error for it and loop.
   - `refusal`: roll the turn back so history stays valid; tell the user.
   - `end_turn`: return the final text.
5. A cap (`AGENT_MAX_ITERATIONS`) stops runaway loops. If the API call itself fails after the SDK's
   built-in retries, the turn is rolled back and the error surfaces to the UI.

A manual loop is used instead of the SDK's beta tool runner because the app must **pause before
sensitive calls for a human decision** and run independent calls in parallel.

### Worked example

> "I want to book a dermatologist appointment tomorrow and also send flowers to my friend."

| Step | Claude's decision | Tools |
|---|---|---|
| 1 | Two independent tasks. Need today's date, my location, options for both. | `get_current_datetime`, `get_user_location`, `search_flowers(occasion=…)` in parallel |
| 2 | Find dermatologists near the user, with next free slots. | `search_doctors(specialization="dermatology", lat, lng)` |
| 3 | Tomorrow is Saturday: Dr. Rao doesn't work; check the others. | `get_available_slots` ×2 in parallel |
| 4 | Present 2-3 doctors and 3 bouquets; ask for the occasion, budget, recipient, address, slot, and patient phone, in one message. | – |
| 5 | User picks. Book, add to cart, confirm delivery slot. | `book_appointment` 🔒, `add_to_cart`, `check_flower_availability` |
| 6 | Check out and schedule a reminder. | `checkout_order` 🔒, `send_notification(send_at=…)` 🔒 |
| 7 | Summary with appointment id + confirmation code, order id + tracking link, reminder time. | – |

## Tools (`agent/tools/`)

`definitions.py` holds one `ToolSpec` per tool: name, description, JSON Schema, handler, domain,
`requires_approval`, and an approval-summary function. The same list feeds the Claude API loop and
the MCP server, so the two never drift.

`executor.py` wraps every call:

| Concern | Behaviour |
|---|---|
| Validation | JSON Schema (`jsonschema` if installed, else required-keys check) → `invalid_input` |
| Human approval | `requires_approval` tools call the `Approver`; decline → `user_declined` (handler never runs). Checkout approval includes the cart. |
| Retries | `TransientServiceError` → exponential backoff (`TOOL_MAX_RETRIES`), then `service_unavailable` telling Claude to continue with independent tasks |
| Business errors | `ServiceError(code, message, details)` → returned to Claude (e.g. `slot_unavailable`, `out_of_stock`, `undeliverable`) so it can recover |
| Bugs | Any other exception → `internal_error`; the conversation survives |

## Memory

| Kind | Where | Lifetime |
|---|---|---|
| Conversation context | `ClinicFlowerAgent.messages` | One session (`/reset` clears; `/save` exports) |
| User preferences | `PreferenceStore` → `.agent_state/preferences/<user>.json` via `save_user_preferences` | Across sessions |

Preferences are loaded into a second system block at session start. They stay out of the first block
so the large, stable system prompt and tool list stay in the prompt cache for every user.

## Human-in-the-loop policy

Gated: `book_appointment`, `reschedule_appointment`, `cancel_appointment`, `checkout_order`,
`send_notification`. The gate is enforced in code (executor), not just requested in the prompt.
The prompt tells Claude not to ask "shall I proceed?" in chat as well, so the user confirms once.

Payments only reference methods already saved on the user's Flourish account (`saved_card`,
`saved_upi`) or cash on delivery. No tool accepts card numbers.

## Reliability notes

- Bookings are idempotent per user + slot: a retried `book_appointment` returns the original booking
  instead of failing or double-booking.
- Stock and delivery slots are re-validated at checkout.
- Slot lists go stale; `slot_unavailable` tells Claude to re-fetch.
- The Anthropic SDK retries 429/5xx/connection errors itself (`max_retries=4`).

## Plugging in real APIs

1. Implement the methods of `ClinicProvider` / `FlourishProvider` / `CommonProvider`
   (`agent/services/base.py`) in a new module, e.g. `services/flourish_api.py`, translating HTTP
   errors: timeouts / 429 / 5xx → `TransientServiceError`; 4xx → `ServiceError` with a clear `code`.
2. Select it in `build_services()` (`services/__init__.py`) via `FLOURISH_PROVIDER=flourish_api`.
3. Pass idempotency keys on create/checkout calls so executor retries can't duplicate orders.
4. Replace `send_notification` with your SMS/email/WhatsApp gateway and a real scheduler for
   `send_at` (the mock just records scheduled reminders in `outbox`).
5. Replace `get_user_location` with device GPS or the user's profile address.

No changes to the orchestrator, prompts or tool schemas are needed unless the real API offers new
capabilities.

## Production checklist

- Authentication and per-user isolation (the mocks trust `AGENT_USER_ID`).
- Persist conversation state (e.g. Redis) and enable server-side compaction for very long sessions.
- Audit log of every approved action (tool name, arguments, approver, timestamp).
- Patient data is health information: encrypt at rest, minimise what's stored in preferences, and
  check local regulation (e.g. India's DPDP Act) before going live.
- Evaluate with scripted conversations (the fake client in `tests/test_agent_loop.py` is a starting
  point) and real-model runs before raising effort or changing prompts.
