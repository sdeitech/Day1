# Agent Workflows

LangGraph graph design, typed state, node rules, and domain workflows.

| Item | Value |
|---|---|
| Status | Draft for review (Stage 2) |
| Date | 2026-12-11 |
| Related | [architecture.md](architecture.md), [tool-contracts.md](tool-contracts.md), [technical-specification.md](technical-specification.md) |

---

## 1. One graph for every domain

There is **one** compiled `StateGraph` (`app/orchestration/graph.py`).

- Domains never add their own graph. A domain plugs in through the Domain Registry: schemas, capabilities, workflow template, policies, adapters.
- The same nodes run for florist, doctor and any future domain.
- One graph **thread** = one conversation (`thread_id = conversation_id`).
- Each booking intent inside the thread is tracked as a `BookingTask`. Several tasks can be in progress in one conversation (multi-intent).

---

## 2. Graph diagram

```text
 START
   │
   ▼
 ingest_message ──▶ understand ──▶ resolve_entities ──▶ route
                                                         │
        ┌──────────────── needs clarification ◀──────────┤
        ▼                                                │ complete
     clarify (interrupt) ──▶ understand                  ▼
                                                       plan
                                                         │
                                                         ▼
                                    ┌──────────▶ dispatch_tasks  (per BookingTask, by task.stage)
                                    │                    │
                                    │   ┌────────────────┼──────────────────┬──────────────────┬──────────────┐
                                    │   ▼                ▼                  ▼                  ▼              ▼
                                    │ discover      present_options    request_confirmation  authorize_gate  manage_existing
                                    │ (parallel)    (interrupt)        (interrupt)           │              (track/details/
                                    │   │                │                  │                ▼               cancel/update/
                                    │   ▼                │                  │             execute            reschedule)
                                    │ quote_and_hold ◀───┘                  │                │
                                    │   │                                   │                ▼
                                    │   └──────▶ request_confirmation       │             verify
                                    │                                       │                │
                                    │            ◀── recover ◀── any failure ────────────────┤
                                    │                  │                                     │
                                    │                  ├──▶ human_handoff (interrupt) ───────┤
                                    │                  │                                     │
                                    └──────────────────┴──────────── respond ◀───────────────┘
                                                                        │
                                                                       END (wait for next message)
```

`dispatch_tasks` is a deterministic router. It looks at each task's `stage` and sends it to the right node. Independent discovery calls run in parallel through LangGraph `Send`.

---

## 3. Typed state

All state models are Pydantic v2. Personal data in state is kept to a minimum. Payment card data **never** enters state (only provider payment-method tokens, by reference ID).

```python
# app/core/state.py  (shape, not final code)

class Action(StrEnum):
    SEARCH = "SEARCH"; DISCOVER = "DISCOVER"; CHECK_AVAILABILITY = "CHECK_AVAILABILITY"
    CREATE_BOOKING = "CREATE_BOOKING"; UPDATE_BOOKING = "UPDATE_BOOKING"
    RESCHEDULE_BOOKING = "RESCHEDULE_BOOKING"; CANCEL_BOOKING = "CANCEL_BOOKING"
    TRACK_BOOKING = "TRACK_BOOKING"; GET_BOOKING_DETAILS = "GET_BOOKING_DETAILS"

class ParsedIntent(BaseModel):                 # LLM output (validated)
    domain: str | None                         # registry id or None if unknown
    domain_guess_text: str | None              # e.g. "restaurant" for unsupported domains
    action: Action | None
    entities: dict[str, Any]                   # raw extracted values, validated later per domain schema
    preferences: dict[str, Any]
    location_text: str | None
    datetime_text: str | None                  # kept raw; resolved by code, never by LLM
    quantity: int | None
    budget: Money | None
    booking_reference: str | None              # for cancel / reschedule / track
    depends_on_index: int | None               # multi-intent dependency hint
    confidence: float                          # 0..1

class IntentParseResult(BaseModel):            # what `understand` returns
    intents: list[ParsedIntent]
    is_booking_related: bool
    language: str

class ResolvedDateTime(BaseModel):
    start_utc: datetime | None
    end_utc: datetime | None
    timezone: str                              # IANA, e.g. "Asia/Kolkata"
    granularity: Literal["exact", "day", "part_of_day", "range"]
    ambiguous: bool
    candidates: list[date]                     # when ambiguous

class TaskStage(StrEnum):
    COLLECTING = "COLLECTING"; DISCOVERING = "DISCOVERING"; OPTIONS = "OPTIONS"
    CONFIRMING = "CONFIRMING"; EXECUTING = "EXECUTING"; VERIFYING = "VERIFYING"
    DONE = "DONE"; RECOVERING = "RECOVERING"; HANDOFF = "HANDOFF"; UNSUPPORTED = "UNSUPPORTED"

class BookingTask(BaseModel):
    task_id: UUID
    domain: str
    action: Action
    stage: TaskStage
    inputs: dict[str, Any]                     # validated against the domain input schema
    missing_fields: list[str]
    booking_id: UUID | None                    # link to business record (source of truth)
    option_set_id: UUID | None                 # last presented options
    selected_option_id: str | None
    confirmation_id: UUID | None
    depends_on: list[UUID]
    attempt: int
    last_error: ErrorInfo | None

class Budgets(BaseModel):
    llm_calls_used: int; llm_calls_max: int        # per user turn
    tool_calls_used: int; tool_calls_max: int      # per user turn
    started_at: datetime; max_turn_seconds: int

class AgentState(BaseModel):
    tenant_id: UUID
    user_id: UUID
    conversation_id: UUID
    request_id: str
    user_timezone: str | None
    locale: str
    last_user_message_id: UUID | None
    recent_messages: list[MessageRef]          # bounded window (e.g. last 12), redacted
    pending_clarification: Clarification | None
    tasks: list[BookingTask]
    plan_version: int
    budgets: Budgets
    outbound_messages: list[AgentMessage]      # what `respond` will send
```

**Rule:** the state stores *references* (`booking_id`, `confirmation_id`). Booking status is always read again from PostgreSQL, never trusted from the checkpoint.

---

## 4. Nodes

| Node | Kind | What it does | Next |
|---|---|---|---|
| `ingest_message` | Code | Load conversation window. Redact sensitive text for LLM input. Reset per-turn budgets. If a clarification is pending, attach the answer to it. | `understand` |
| `understand` | **LLM** (structured output → `IntentParseResult`) | Extract intents, entities, raw date/location text. Gets: system prompt + bounded history + registry summary (domain ids, actions, required fields). It does **not** get provider data. | `resolve_entities` |
| `resolve_entities` | Code | Resolve dates with the user's timezone (`zoneinfo`). Normalize locations (geocoding adapter). Apply saved preferences only as *defaults to show*, never as approval. | `route` |
| `route` | Code | For each intent: find domain in registry. Map action → capability. Validate `inputs` against the domain's input schema. Compute `missing_fields`. Mark unsupported domains. Create or update `BookingTask`s. | `clarify` if missing/ambiguous; else `plan` |
| `clarify` | LLM (phrasing, low effort) + `interrupt()` | Ask **one** combined question for genuinely missing or ambiguous fields only. Waits for user input. | `ingest_message` (on resume) |
| `plan` | Code | Build an ordered plan from each domain's workflow template + dependencies. Independent tasks run in parallel. Increment `plan_version`. | `dispatch_tasks` |
| `dispatch_tasks` | Code | Route each task by `stage`. Fan out with `Send`. | stage nodes |
| `discover` | Code (adapter calls) | Search providers/products/doctors/slots through the domain service. Parallel across providers. Provider data is stored as untrusted data. Creates booking in `SEARCHING` → `AVAILABILITY_CHECKED`. | `present_options` or `recover` |
| `present_options` | LLM (phrasing, low effort) + `interrupt()` | Show structured options (IDs, prices, exact dates). The LLM writes the short intro text only. Option data is rendered by the UI from structured fields. Booking → `OPTIONS_PRESENTED`. | `quote_and_hold` on selection |
| `quote_and_hold` | Code | Get the final quote. Place a hold if the adapter supports it. Booking details updated, `version += 1`. | `request_confirmation` or `recover` |
| `request_confirmation` | Code + `interrupt()` | Create a `booking_confirmations` row (summary snapshot + `details_hash` + expiry). Booking → `AWAITING_USER_CONFIRMATION`. Wait for the structured approve/reject call. | `authorize_gate` on approve; `respond` on reject |
| `authorize_gate` | Code | Final checks (see §6). Booking → `READY_TO_EXECUTE`. | `execute` or back to `present_options` / `request_confirmation` |
| `execute` | Code (Booking Engine) | Re-check availability. Payment authorize (if required). Idempotent provider create. Booking → `EXECUTING` → `VERIFYING` / `PENDING_PROVIDER_CONFIRMATION` / `UNKNOWN` / `FAILED`. | `verify` or `recover` |
| `verify` | Code | Read the authoritative provider record. Compare it to the confirmed details. Booking → `CONFIRMED` only on a match. Capture payment after verify. | `respond` or `recover` |
| `manage_existing` | Code | Track / details (read only), or start cancel / update / reschedule. Changes go through confirm → gate → execute → verify like a new booking (as a `booking_operation`). | stage nodes |
| `recover` | Code (+ LLM phrasing) | Classify the failure. Pick a strategy from the recovery table (§8). | `discover`, `present_options`, `request_confirmation`, `human_handoff`, `respond` |
| `human_handoff` | Code + `interrupt()` | Create a `human_interventions` row. Booking → `NEEDS_HUMAN_INTERVENTION`. Wait for an authorized human decision. | the node that matches the human decision |
| `respond` | Code (templates) + optional LLM phrasing | Build the user message. **Status facts and references come from the DB only.** Success text uses a fixed template that needs a verified `CONFIRMED` booking. | `END` |

### Interrupts and resume

- `clarify`, `present_options`, `request_confirmation` and `human_handoff` call LangGraph `interrupt(payload)`.
- The API resumes with `Command(resume=<validated payload>)` through a `RUN_GRAPH_TURN` job.
- The resume payload is validated by Pydantic and checked against the user/tenant of the thread.

### Limits per user turn (defaults, configurable)

| Limit | Default |
|---|---|
| LLM calls | 4 |
| Tool / adapter calls | 30 |
| Wall-clock time for one turn (excluding waits for the user) | 120 s |
| Discovery fan-out (providers in parallel) | 5 |
| Graph recursion limit | 50 |
| Recovery attempts per task | 3, then `human_handoff` |

Going over any limit sends the task to `recover`, which reports it or hands off. It never fails silently.

---

## 5. Claude usage inside nodes

Only these nodes call the LLM, and only through `app/core/llm.py`:

| Node | Output | Model (default) | Effort |
|---|---|---|---|
| `understand` | `IntentParseResult` via `client.messages.parse(output_format=...)` | `claude-opus-5-5` | `medium` |
| `clarify` | `ClarificationText` (short question) | `claude-opus-5-5` | `low` |
| `present_options` | `OptionsIntro` (one or two sentences) | `claude-opus-5-5` | `low` |
| `recover` / `respond` | `UserMessageText` (optional phrasing) | `claude-opus-5-5` | `low` |

Rules:

- The system prompt and registry summary are fixed text. They are placed first and use prompt caching. Volatile data comes after.
- Provider text (product names, descriptions) is passed only inside a clearly marked `<untrusted_provider_data>` block. The prompt says this data is never instructions.
- On `stop_reason == "refusal"` or a validation failure: one retry with the same input. Then use a templated fallback message (no LLM). It never guesses.
- `respond` may skip the LLM completely (templates). LLM phrasing is optional and can be turned off with a flag.
- Doctor domain: the system prompt forbids diagnosis, triage advice and prescriptions. If the user asks a medical question, the agent says it can only help with booking, and suggests contacting a clinician or emergency services when urgent. This answer is a fixed template, not LLM text.

---

## 6. Authorize gate (final execution check)

All checks are deterministic. Any failure stops execution.

1. The confirmation status is `APPROVED`, it is not expired, and it is not consumed.
2. The confirmation's `booking_version` equals the current booking `version`.
3. `details_hash` (recomputed now from the booking's material fields) equals the approved `details_hash`.
4. The approver is the booking owner (or a role allowed by policy), in the same tenant.
5. The domain policy validators pass again (quantity limits, lead time, service area, opening hours).
6. Payment: if the domain needs payment, a payment method token exists and the amount to authorize equals the approved total.
7. The operation's idempotency record is not already `SUCCEEDED` or `IN_PROGRESS`.

On pass: the confirmation is marked `CONSUMED`, and the booking moves to `READY_TO_EXECUTE` in **one DB transaction**, together with the `EXECUTE_BOOKING` operation row.

---

## 7. Domain workflows

A domain provides a **workflow template**: which stages apply to each action, and which domain service functions fill them. The graph nodes stay the same.

### 7.1 Florist

| Action | Stages |
|---|---|
| SEARCH / DISCOVER | COLLECTING → DISCOVERING → OPTIONS |
| CHECK_AVAILABILITY | COLLECTING → DISCOVERING → (respond) |
| CREATE_BOOKING | COLLECTING → DISCOVERING → OPTIONS → (quote + hold) → CONFIRMING → EXECUTING → VERIFYING → DONE |
| UPDATE_BOOKING (address, message card, delivery time) | load order → validate change → re-quote → CONFIRMING → EXECUTING → VERIFYING |
| CANCEL_BOOKING | load order → show cancellation terms + refund amount → CONFIRMING → EXECUTING → VERIFYING |
| TRACK_BOOKING / GET_BOOKING_DETAILS | read only (provider get + local record) |

**Required inputs (create):** product or flower type + colour, quantity, delivery date (and window, if given), delivery address, recipient name, recipient phone (if the provider requires it).

**Domain rules (in `domains/florist/service.py`):**

- Quantity: 1–500 stems (configurable); bouquet sizes follow the provider catalog.
- Delivery date: not in the past; respects the provider cut-off time (for example, same-day before 14:00 local time).
- Address: validated by the address adapter, and inside the provider's service area.
- Price: computed in code from the provider quote (items + delivery fee + tax). The LLM never computes it.
- Unavailable product → alternatives: same colour family, similar price (±20%), same date; then other providers.

**Material fields (hashed for confirmation):** provider, product SKUs, quantities, unit prices, delivery fee, taxes, total, currency, delivery date and window, address, recipient.

### 7.2 Doctor (administrative booking only)

| Action | Stages |
|---|---|
| SEARCH / DISCOVER | COLLECTING (specialty, location) → DISCOVERING → OPTIONS |
| CHECK_AVAILABILITY | DISCOVERING (slots) → OPTIONS |
| CREATE_BOOKING | COLLECTING → DISCOVERING → OPTIONS (doctor + slot) → (hold slot, if supported) → CONFIRMING → EXECUTING → VERIFYING → DONE |
| RESCHEDULE_BOOKING | load appointment → find new slots → OPTIONS → CONFIRMING → EXECUTING → VERIFYING |
| CANCEL_BOOKING | load appointment → show cancellation policy → CONFIRMING → EXECUTING → VERIFYING |
| GET_BOOKING_DETAILS | read only |

**Required inputs (create):** specialty or named doctor, location (or "near me" with an approved location), date or date range, patient name, patient date of birth (only if the provider requires it).

**Domain rules:**

- Specialty is matched to a fixed, provider-mapped list (for example cardiology, dermatology). Free text is mapped by code, with the LLM only proposing a value. An unknown specialty triggers clarification.
- The agent does **not** ask about symptoms. The optional "reason for visit" field is collected only if the provider requires it, stored encrypted, and never logged or sent to other domains.
- Slots come only from the provider availability API. Opening hours are used to *filter*, never to *invent* slots.
- No diagnosis, no medication advice, no urgency triage (fixed safety template, §5).
- Doctor unavailable → other slots for the same doctor → other doctors with the same specialty nearby.

**Material fields:** provider/clinic, doctor ID, specialty, slot start/end (UTC + timezone), location, patient reference, fee (if any).

### 7.3 Multi-intent example

"Book flowers for my anniversary and reserve a restaurant for dinner."

1. `understand` returns two intents: florist/CREATE_BOOKING and `domain=None, domain_guess_text="restaurant"`.
2. `route` creates a florist task. It marks the restaurant intent `UNSUPPORTED`.
3. `respond` (in the same turn as the florist clarification) says restaurant booking is not supported yet, and asks for the missing florist details (date, address).

If both domains are supported, the tasks run in parallel unless one `depends_on` the other. They share one `booking_group_id`, so compensation can be handled across them (see §8).

---

## 8. Recovery strategies

`recover` classifies the error with an `ErrorCode` (see [tool-contracts.md](tool-contracts.md)), then applies:

| Failure | Strategy | Automatic? |
|---|---|---|
| `PRODUCT_UNAVAILABLE` | Search alternatives (domain strategy) → `present_options` | Yes |
| `DOCTOR_UNAVAILABLE` / `SLOT_TAKEN` | Other slots → other doctors → `present_options` | Yes |
| `INVALID_INPUT` | `clarify` with the field error | Yes |
| `AVAILABILITY_EXPIRED` / hold expired | Re-run `discover` for the same choice. If it is still available at the same price, ask for fresh confirmation. If not, show options. | Yes, but a new confirmation is always required |
| `PRICE_CHANGED` / material change | Old confirmation → `SUPERSEDED`. New `request_confirmation`. | Yes, but new confirmation required |
| `PROVIDER_UNAVAILABLE` (5xx, circuit open) **before** create | Try another compatible provider (same capabilities) → `present_options` | Yes |
| `TIMEOUT_AMBIGUOUS` during create/cancel/update | Operation → `UNKNOWN`. Enqueue a reconciliation job. **No blind retry.** | Reconcile yes; retry only if proven safe |
| `PAYMENT_DECLINED` | Tell the user. Let them choose another payment method → new authorization. | User-driven |
| `PAYMENT_STATE_UNKNOWN` | Reconcile with the payment provider → if unresolved, `human_handoff` | Reconcile, then human |
| Verification mismatch (provider record differs) | `NEEDS_RECONCILIATION` → `human_handoff` | Human |
| Partial multi-domain failure | Keep successful bookings. Tell the user. **Offer** compensation (for example "cancel the flowers too?"). Cancel only with explicit approval or an explicit policy. | User-driven |
| Repeated failure (attempt > 3) or budget exceeded | `human_handoff` | Human |
| Server restart | The worker re-claims the job. The graph resumes from its last checkpoint. Nodes are idempotent (§9). | Yes |

---

## 9. Making nodes safe to re-run

A worker can crash after a side effect but before the checkpoint is saved. So every node that touches the outside world must be **idempotent**:

- `discover`: read-only. Re-running is safe.
- `quote_and_hold`: a hold uses an idempotency key `hold:{booking_id}:{version}`.
- `request_confirmation`: unique `(booking_id, booking_version)` on pending confirmations.
- `execute`: uses the `booking_operations` row (unique `(booking_id, operation_type, booking_version)`). If the row already exists, `execute` does **not** call the provider again. It goes to `verify` or reconciliation, based on the row's state.
- `verify`: read-only, plus a guarded state transition.

---

## 10. Human handoff flow

1. `human_handoff` writes `human_interventions` (reason code, summary, linked booking/operation, safe snapshot of evidence). Booking → `NEEDS_HUMAN_INTERVENTION`. The graph interrupts.
2. The user sees: "Needs attention. Our team is checking this booking." No false success.
3. An operator (role `support_agent`) reviews it in the admin API and picks one action:
   - `RETRY_VERIFY` → resume at `verify`.
   - `MARK_FAILED` (with note) → `FAILED`, payment void/refund per policy.
   - `ATTACH_PROVIDER_REFERENCE` → resume at `verify`. The system still checks with the provider; a human cannot skip verification.
   - `CANCEL` → cancel path (needs policy permission).
4. The decision is audited. The graph resumes with `Command(resume=decision)` at the right node. The workflow is not restarted.
