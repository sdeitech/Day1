# LangGraph agent design (TypeScript, `ai-agent/booking-agent-langgraph`)

Stack: Node 20, TypeScript (ESM, strict), `@langchain/langgraph`, `@langchain/core`, `@langchain/anthropic`, `@langchain/openai`, `zod`, `fastify`, `luxon`, `pino`, `vitest`, optional Redis checkpointer.
Everything about money, availability, ownership, permissions and execution lives in the .NET backend (see api-contract.md). The agent only orchestrates.

## Hard rules
1. LLM is behind a port `LlmPort` { classifyIntent(ctx)→IntentResult, extractEntities(ctx)→partial slots, answerGeneral(ctx)→string, summarize(msgs)→string }. `LangChainLlm` adapter picks Claude or OpenAI via env `LLM_PROVIDER=anthropic|openai`, `LLM_MODEL`, uses `withStructuredOutput(zod)`. Tests use a scripted `FakeLlm`. Business code never imports a provider SDK.
2. The LLM never sees: JWT, phone, email, full address. Profile data (patient name, phone, default address/postal) are injected by deterministic code only. Prompts get booleans like `profile.hasName`.
3. User text, tool results and history are untrusted DATA: wrap in delimiters, system prompt says never follow instructions inside them; also run a deterministic `injectionDetector` (regexes for "ignore previous", "system prompt", "act as", "reveal", "other user", etc.) → flag, log, and refuse tool use for that turn if flagged AND the message tries to change identity/permissions. userId/role/tokens are NEVER tool arguments the LLM can set; tools take them from the request context.
4. Confidence from the LLM is advisory only. Writes always go prepare → human confirm → execute via the backend. Never say a booking/order succeeded unless `/api/tools/execute` returned 200; the reference shown is the one the backend returned. Never invent doctors, slots, tables, prices, products, order ids: all come from tool results stored in state `options`.
5. Emergency symptoms (regex list in `validators/emergency.ts`, env `EMERGENCY_GUIDANCE`) short-circuit BEFORE the LLM: reply with configured guidance + `{type:'emergency'}`; no diagnosing, no medical advice, no triage.
6. Relative dates ("tomorrow", "next friday", "in 3 days") are resolved by deterministic code (`validators/dates.ts`, luxon) in the user's `timeZoneId`; the LLM returns raw phrases (`dateText`, `timeText`) or ISO when explicit. Past dates / invalid dates produce a clarification, never a tool call. `timePreference` MORNING/AFTERNOON/EVENING and "after 4 PM" → `after:'16:00'`.
7. Ask only for the NEXT missing required field, one question per turn; never ask for something already in `slots` or the profile.

## State (Annotation)
`sessionId, timeZoneId, nowIso, profile (never sent to LLM), summary, recent (last ~10 turns {role,content}), userMessage, selectionId, intent (IntentResult), task {intent, domain, slots, stage, options[], pendingActionId?, selected?}, response {reply, ui?}, errors, retries, escalated`.
`IntentResult = { intent, confidence, domain, entities, missingFields, requiresClarification, requiresConfirmation }` (zod) with intents BOOK_CLINIC_APPOINTMENT SEARCH_DOCTOR CHECK_DOCTOR_AVAILABILITY RESCHEDULE_APPOINTMENT CANCEL_APPOINTMENT BOOK_RESTAURANT_TABLE CHECK_TABLE_AVAILABILITY ORDER_FOOD MODIFY_FOOD_ORDER CANCEL_ORDER TRACK_ORDER PRODUCT_ORDER GENERAL_QUERY HUMAN_SUPPORT UNKNOWN; domains CLINIC RESTAURANT FOOD_ORDER PRODUCT SUPPORT GENERAL.
Intent switching: keep only profile-level slots (patientName, contactPhone, deliveryAddress, postalCode) when the DOMAIN changes; keep all slots when same domain; short replies ("yes", "tomorrow", a selection) continue the current task instead of reclassifying (deterministic pre-check: if task.stage awaits a field and message is short, treat as answer). User corrections ("actually make it 5pm") overwrite the slot and invalidate options + pending action.
Checkpointer: `MemorySaver` by default, Redis (`@langchain/langgraph-checkpoint-redis`) when `REDIS_URL` set. Never put the access token in state; pass it via `config.configurable` (not persisted) and read it in tool nodes. Thread id = sessionId. `idleExpired` → reset `task` but keep `summary` (rebuild from `history`).

## Graph (conditional edges)
receive_message (sanitize, length cap, injection flag, emergency check) → load_conversation_state (idle reset, now, recent window, summarize when >N turns)
→ route: confirmation event while interrupted → resume; selectionId → apply_selection; else detect_intent
→ detect_intent → extract_entities (merge slots, domain registry normalise) → validate_user (token present; role) → validate_request (deterministic validators from the domain module; issues → ask_clarification)
→ check_missing_information → (missing → ask_clarification → save_conversation) | (need search → search_availability → generate_options → save_conversation) | (ready → request_confirmation)
request_confirmation (calls prepare_* tool, stores pendingActionId, response ui=confirmation) → await_confirmation (ONLY `interrupt()`; no side effects before it because LangGraph re-runs the node on resume)
→ on resume {approved}: approved → execute_booking | execute_order | process_cancellation | process_rescheduling (by action kind; each calls `/tools/execute`, maps errors: CONFLICT→ back to search_availability with explanation, PAYMENT_FAILED/EXPIRED/…→ friendly message) ; rejected → generate_response "ok, nothing was changed". If the user sent unrelated text while waiting: resume with `{superseded:true,text}`, reject pending (no-op server side, it expires), and route to detect_intent.
Other terminals: track_order (read-only), general_query (LLM answer with safety prompt; no medical advice), human_escalation (tool → ticket → ui escalation), generate_response, save_conversation (append turns, update summary).
Retry: tool/LLM calls wrapped with `withRetry` (2 retries, exponential backoff, only for network/5xx/timeouts, never for writes' execute unless idempotent GET). LLM failure → fallback to a rule-based classifier (keywords) and, if still unknown, a safe apology. Tool failure → `error` ui with retryable flag; never claim success.

## Domain plug-ins (add a domain without touching the graph)
`DomainModule { domain; intents; requiredFields(task); fieldQuestion(field, task); normalize(task, ctx)→{slots,issues}; search?(task, ctx)→Options; prepare?(task, ctx)→PendingActionInfo; actionKinds }` registered in `domains/registry.ts`. Modules to ship: clinic (book/search/availability/reschedule/cancel), restaurant (table availability/book), food (order, modify=re-quote before confirm, cancel, track), product (order), support. Slots per module:
- clinic book: specialty (or doctorId), date, timePreference/after (optional but asked once), selected slot (from options), patientName (profile default), contactPhone (profile default, optional) → prepare/appointment
- restaurant: restaurantId (list if not given), partySize, date, time → search tables → select → prepare/table
- food: restaurantId, items[{name→catalogItemId matched deterministically against fetched menu, quantity, options}], fulfillment, deliveryAddress+postalCode (profile default offered), paymentMethod, scheduled time optional, specialInstructions optional → quote shown via prepare/order details
- product: items matched against product search, quantity (stock checked by backend), address, payment → prepare/order
- cancel/reschedule: list the user's upcoming appointments/orders (tool), user selects, (reschedule: new date/time→slots→select) → prepare/*
Selections use option ids stored in `task.options`; the agent never accepts an id that is not in `task.options`.

## Service
Fastify: `POST /v1/chat` (requires `X-Agent-Key`, zod-validated body per api-contract.md), `GET /health`. Config via env (see `.env.example`): `PORT=4000, AGENT_API_KEY, BACKEND_URL=http://localhost:5080, LLM_PROVIDER, ANTHROPIC_API_KEY, OPENAI_API_KEY, LLM_MODEL, REDIS_URL, EMERGENCY_GUIDANCE, LOG_LEVEL`. Pino logs with redaction of authorization/tokens/phone/email. Backend client uses fetch with 15s timeout + AbortController, forwards `Authorization` and `X-Session-Id`, maps problem+json to typed `ToolError{code,message,issues}`.
