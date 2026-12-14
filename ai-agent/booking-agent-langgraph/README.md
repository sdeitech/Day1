# booking-agent-langgraph

LangGraph (TypeScript) agent service of the multi-domain booking/ordering assistant. It only **orchestrates**:
availability, prices, stock, ownership, permissions and execution live in the .NET backend
(`docs/api-contract.md`). Architecture and hard rules: `docs/agent-design.md`.

```
Angular -> .NET API (/api/agent/chat) -> POST {AGENT_URL}/v1/chat (X-Agent-Key) -> this service -> .NET tool endpoints (user's JWT)
```

## Run

Requires Node >= 20 (Node >= 20.19 recommended; the Docker image uses `node:20-alpine`).

```bash
npm install
cp .env.example .env        # set AGENT_API_KEY and an LLM key (or LLM_PROVIDER=none for rule-based only)
npm run dev                 # tsx watch, or: npm run build && npm start
npm run typecheck           # tsc --noEmit
npm test                    # vitest (no network, no API keys needed)
docker build -t booking-agent-langgraph .
```

| Env | Meaning |
| --- | --- |
| `PORT` (4000), `HOST`, `LOG_LEVEL` | HTTP server / pino |
| `AGENT_API_KEY` | required; compared (constant time) with the `X-Agent-Key` header |
| `BACKEND_URL`, `BACKEND_TIMEOUT_MS` | .NET backend, 15 s timeout per call |
| `LLM_PROVIDER` | `anthropic` \| `openai` \| `none` (rule-based only); `LLM_MODEL`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENAI_BASE_URL` (OpenAI-compatible endpoint, see below), `LLM_TIMEOUT_MS` |
| `REDIS_URL` | optional Redis checkpointer (`@langchain/langgraph-checkpoint-redis`); unreachable/unset -> `MemorySaver` |
| `EMERGENCY_GUIDANCE` | text returned (with `{type:'emergency'}`) when emergency symptoms are detected |

HTTP surface: `POST /v1/chat`, `POST /v1/extract` (forms, below) and `GET /health` exactly as in api-contract.md ("API -> agent service"). JSON `null`s sent by
.NET are accepted. `UiPayload.price` is emitted as a number.

## Layout

```
src/
  server.ts, app.ts, config.ts, logger.ts   Fastify service, env config, pino with redaction
  graphs/bookingGraph.ts                    StateGraph: nodes + conditional edges (pure routing functions)
  graphs/agent.ts                           BookingAgent facade: per-session lock, interrupt/resume, request context
  nodes/                                    receive_message, load/save_conversation_state, detect_intent, extract_entities,
                                            validate_user/request, check_missing_information, ask_clarification,
                                            search_availability, generate_options, apply_selection, request_confirmation,
                                            await_confirmation (interrupt), execute_booking/order, process_cancellation/rescheduling,
                                            track_order, general_query, human_escalation, generate_response
  domains/                                  DomainModule contract, registry, clinic, restaurant, food, product, support
  tools/                                    typed tool wrappers (zod input, retry on reads only, ToolError)
  services/                                 backendClient (+types), llm port, langchainLlm, ruleBased, resilientLlm, fakeLlm,
                                            checkpointer, retry, errors
  validators/                               dates (luxon), emergency, injection, sanitize/redaction, typed selection
  state/                                    zod schemas (IntentResult, Entities, UiPayload...), Annotation state, merge/invalidation
  prompts/                                  system prompts + untrusted-data delimiters
tests/                                      vitest, FakeBackend (in-process BackendPort) + FakeLlm
```

## Key behaviours

* **LlmPort** (`classifyIntent`, `extractEntities`, `answerGeneral`, `summarize`). `LangChainLlm` uses `ChatAnthropic`/`ChatOpenAI`
  with `withStructuredOutput(zod)`; output is re-validated with zod. `ResilientLlm` retries once, then falls back to the
  deterministic `RuleBasedLlm` (keyword classifier + regex extractor, canned safe answer). `FakeLlm` is the scripted test double.
  The model sees only redacted text (phones, e-mails and saved profile values masked) and booleans such as `profile.hasName`.
* **Writes** are `prepare_*` -> human confirmation -> `execute_action`. `await_confirmation` contains only `interrupt()`.
  The service resumes with `Command({resume})`. Success is reported only when `/api/tools/execute` returned 200 and the
  reference shown is the backend's; `NOT_CONFIRMED`, `PAYMENT_FAILED`, `EXPIRED`, timeouts etc. never read as success;
  `CONFLICT` goes back to availability search.
* **Token handling**: the access token lives only inside the per-request `BackendPort` object passed in
  `config.configurable.request`. It is an object on purpose: LangGraph copies *primitive* configurable values into checkpoint
  metadata. A test scans the checkpoint store to prove the token is never persisted. Tools have no user/role/token arguments.
* **Dates** are resolved by `validators/dates.ts` in the request's `timeZoneId`; past/invalid dates produce a clarification
  before any tool call.
* **Intent switching**: domain change keeps only `patientName/contactPhone/deliveryAddress/postalCode`; same domain keeps slots;
  short replies while a field is awaited continue the task (no re-classification); corrections overwrite slots and invalidate
  options and the pending action; typed selections ("2", "the second one", "4:30 pm") map only to ids in `task.options`.
* **Adding a domain**: implement `DomainModule` (`requiredFields`, `fieldQuestion`, `normalize`, optional `search`, `applySelection`,
  `prepare`), register it in `domains/registry.ts`. If it needs new intents/domains add them to the enums in `state/schema.ts`
  (and to `ACTION_NODE` in `nodes/execute.ts` for new pending-action kinds). No node or edge changes.

## Voice/text -> form extraction (`POST /v1/extract`)

Contract: `docs/forms-contract.md` (schemas CLINICAL and LOGISTICS). Same `X-Agent-Key` auth and zod validation as `/v1/chat`
(400 `{error:'invalid_request', issues}`, 401). Code lives in `src/forms/`.

Pipeline (each step reported in `steps[]` with `ms`): **sanitize** (control chars, 8000 char cap, injection detector adds a
`possible_prompt_injection` issue but extraction continues, `current` is cleaned) -> **extract** (LLM via `LlmPort.extractForm`
with structured output, else the deterministic rules extractor) -> **normalize** (sex synonyms, dates via `validators/dates.ts` in
`timeZoneId`, pincode/phone/email cleanup, boolean and number words, tonnes -> kg, dose/frequency canon) -> **merge** (new non-empty
values overwrite, nulls never erase, lists append with case-insensitive dedupe, medications merge by name and `action` updates,
a nameless "500 mg twice daily" attaches to the latest incomplete drug) -> **validate** (`issues`, `missingRequired` such as
`medications[0].dose`; deterministic `nextQuestion` for the first missing required field).

* `patch` = only fields whose value changed this turn. Arrays (`history`, `investigations`, `medications`) are returned **whole**
  (the full new list) when they changed, so a client can deep-assign the patch.
* `evidence` = short quotes. LLM quotes that are not really in the transcript are dropped; rules quotes come from the digit-normalised
  text ("twelve" shows as "12").
* Invalid but present values (5-digit pincode, BP 320/80, bad email, past pickup date) are **kept and flagged** in `issues`, not dropped.
* `engine: 'llm'` or `'rules'`. `degraded: true` means the LLM was configured but failed (after one retry) and rules were used.
  With `LLM_PROVIDER=none` / no key it is `engine: 'rules', degraded: false`. The endpoint never returns 5xx because of an LLM error.
* Safety: the prompt says extract only what was said; the transcript is wrapped as untrusted data; model output only passes through the
  field whitelist; drug names and diagnoses the model returns that do not appear in the transcript are dropped. Logs contain only
  lengths, counts, timings and engine (never the transcript, `current` or values).
* Small local models: `LangChainLlm.extractForm` tries provider structured output, and if that fails for a non-transient reason falls
  back to plain JSON with lenient parsing (fences, prose, trailing commas, truncated braces) plus **one** repair retry.

**Provenance** (`src/forms/provenance.ts`, contract section "Provenance / traceability"): the response has `provenance[path]` for every
populated field, every list item (`history[0]`) and medication sub-field (`medications[1].dose`); `evidence` is derived from it
(`{path: quote}`). Request accepts optional `turn` (default 1) and `currentProvenance` (echo the previous response's `provenance`).
* Offsets (`start/end`, 0-based, end exclusive, plus `line/column/sentence`) are computed **by code** against the client's original
  transcript: case-insensitive exact search, then whitespace-tolerant, then number-word tolerant (the transcript is converted with an index
  map back to the original, so "one twenty over eighty" yields the span of those words). The LLM returns only quotes plus optional
  `inferred`/`reason`/`confidence` hints, never offsets. If no quote can be located: origin `inferred`, null offsets, reason says so.
* Origin is classified deterministically: value literally inside the quote -> `extracted`; changed by `normalize.ts` (number words, BD ->
  twice daily, "he" -> male, tonnes -> kg, spoken email...) -> `normalized`; relative dates (reason names the time zone and today),
  implied medication action ("put him on"), package_type derived from "cartons", or an LLM `inferred` hint -> `inferred`. Untouched
  values are `carried` (from `currentProvenance`) or `user_edit` when the current value differs from what `currentProvenance` recorded
  (without `currentProvenance` they are reported as `carried`). Rules confidence is fixed per origin (0.9/0.8/0.65).

Run against a local Ollama model (no API key needed):

```bash
ollama pull qwen2.5:3b
# .env
LLM_PROVIDER=openai
LLM_MODEL=qwen2.5:3b
OPENAI_BASE_URL=http://localhost:11434/v1     # Groq: https://api.groq.com/openai/v1 (+ OPENAI_API_KEY)
```

Try it (rules engine works with `LLM_PROVIDER=none`):

```bash
curl -s localhost:4000/v1/extract -H "X-Agent-Key: $AGENT_API_KEY" -H 'content-type: application/json' -d '{
  "scenario":"CLINICAL","timeZoneId":"Asia/Kolkata","current":null,
  "transcript":"Patient John Mathew, ID P-10234, 45 year old male, complaining of chest tightness for three days. BP one twenty over eighty. Start metformin 500 mg twice daily. Follow up after 2 weeks."}'
# next turn: send the returned "values" back as "current"
curl -s localhost:4000/v1/extract -H "X-Agent-Key: $AGENT_API_KEY" -H 'content-type: application/json' -d '{
  "scenario":"LOGISTICS","current":null,
  "transcript":"I am Rohan Mehta from Acme Logistics Pvt Ltd, shipping steel pipes from Mumbai pincode 400001 to Delhi pincode 110001, 12 cartons weighing 2 tonnes, not hazardous, pickup tomorrow."}'
```

Sample transcripts: `tests/fixtures/forms.ts`; tests: `tests/forms.test.ts`.

## Known limitations

* Cancelling a table reservation is not offered (the backend has no prepare endpoint for it); users are routed to support.
* A placed order cannot be modified (no backend endpoint); the assistant offers cancel + re-order. Editing the basket **before**
  confirmation re-quotes through `prepare/order`.
* With `MemorySaver` a service restart loses in-flight confirmations; the API's `history` rebuilds the context and a stale
  confirmation is answered with "no longer valid" (nothing executes).
* Tests run on Node 20 via real sockets; `fastify.inject` needs Node >= 20.19 (ESM `cookie`) so it is not used.
* Form extraction rules engine is English-only regex/keyword matching: it handles the common dictation patterns but not free-form
  paraphrases (use an LLM for those). Medication names without a dose/frequency are only recognised after a start/continue/stop verb
  and a known-drug list or drug-like suffix. Persisting multi-turn form state is the caller's job (send `values` back as `current`).
