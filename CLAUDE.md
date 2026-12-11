# Booking Concierge — working rules

A LangGraph + TypeScript agent that routes between **clinic appointments** and
**flower delivery**, then books from the right system.

## The one rule that matters: layer discipline

Three layers. The dependency arrow **only points downward**. Breaking this is
the main way to damage the project.

| Layer | Directory | What belongs here | Hard rule |
|---|---|---|---|
| **Intelligence** | `src/agent/intelligence/` | Router, reasoner, prompts, provider adapter | The **only** place a model is called |
| **Deterministic** | `src/agent/deterministic/` | `policy.ts`, `guardrails.ts` | Pure functions. No model, no I/O, no `Date.now()` except via an injected `now` |
| **Execution** | `src/agent/execution/` | Tools, fake data, `runTools.ts` | Tools are dumb. They never decide *when* or *in what order* to run |

Before adding code, decide which layer it belongs to:

- "The agent should *understand* X"   → intelligence (usually a prompt change)
- "The agent must *never* do X"       → deterministic (a guardrail — a prompt is not enough)
- "The agent should be able to do X"  → execution (a new tool)

### Things that are always wrong here

- Importing `@langchain/anthropic` (or any provider) outside `intelligence/model.ts`.
- A tool in `execution/` deciding which tool runs next.
- A safety rule enforced only by prompt text when it could be a guardrail.
- Using LangGraph's prebuilt `ToolNode` — we use `execution/runTools.ts` so every
  call passes the guardrails first.
- Ending a turn with an unanswered `tool_call`. Every call gets exactly one
  result, blocked or not, or the next turn breaks.

## Commands

```bash
npm test              # 112 offline tests, no API key, no tokens. Run this first.
npm run typecheck     # tsc --noEmit — must be clean before you finish
npm run models        # lists model ids the configured key can actually use
npm run dev           # interactive CLI
npm run serve         # web UI on http://127.0.0.1:3000 (localhost only)
npm run test:routing  # live routing eval — COSTS TOKENS, ask before running
```

`npm test` and `npm run typecheck` are free and fast. Run both after any change.
Never run `npm run test:routing` without the user's say-so — it bills their key.

## Adding things

**Anything safety-related** → `deterministic/safety.ts`. Two standing rules.
First, an emergency flag must NEVER block a turn — it prepends guidance to the
system prompt and the agent still helps; refusing someone in distress is the
worst outcome. Second, every new detection pattern needs a matching
FALSE-POSITIVE test: a screen that fires on "I'm dying to get this tooth fixed"
is worse than no screen, because people learn to route around it. Remember the
domain — `/fitting/` means fitting a crown here, not a seizure. Helpline numbers
must be verified before they go in; a wrong emergency number is actively harmful.

**The web UI** → `src/server.ts` + `public/index.html`. A thin entry point beside
`index.ts`/`ask.ts`, and it must stay that way: it reuses `buildAgent()` and adds
no logic of its own. It binds to 127.0.0.1 ONLY — the process holds the user's
API key and their bookings database, so never change the host without asking. It
streams NDJSON so the trace appears live.

**Storage** → `execution/db.ts` (SQLite via Node's built-in `node:sqlite`; no
dependency). Two rules: integrity constraints belong in the SCHEMA, not in
TypeScript — `appointments.slot_id` is UNIQUE, which is what actually prevents
double-booking — and availability is DERIVED by join, never stored as a mutable
flag. Every write goes through `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`. Tests
must run with `DATABASE_PATH=:memory:` so they never touch real data.

**Anything touching the live web** → `execution/search/`. Two standing rules:
search results are untrusted attacker-controllable text, so they must be
sanitised and returned inside the untrusted envelope; and they must never become
a prerequisite for a commit. `COMMIT_RULES` prerequisites are internal lookup
tools only — never `web_search`. That is what stops a hostile page from talking
the agent into a booking (tests in `tests/guardrails.test.ts`).

**A real-world URL** → `execution/directory/data.ts` only, and only after you have
verified the domain yourself. Bump `VERIFIED_ON`. The agent must never produce a
URL that did not come out of that file.

**A new tool** → `execution/<domain>/tools.ts`, register in `execution/registry.ts`,
add tests. If it is irreversible, it must also get a `COMMIT_RULES` entry in
`deterministic/guardrails.ts` naming the lookup that must succeed first.

**A change to the graph or the agent loop** → add a case to `tests/graph.test.ts`.
It uses `setModelOverride()` (test-only, in `intelligence/model.ts`) to script the
LLM, so the whole loop is testable for free. Always restore with
`setModelOverride(null)` in `afterEach`.

**A new guardrail** → add the code to `GuardCode`, implement in `checkToolCall`,
and add a case to `tests/guardrails.test.ts`. A guardrail without a test does not
count as done.

**A new routing behaviour** → add cases to `tests/cases.ts` first, then change
`intelligence/prompts.ts`. The dataset is the spec.

## Provider notes

Multi-provider (Google / Groq / Ollama / Anthropic), all behind
`intelligence/model.ts`. Three things that cause 400s if you forget them:

1. Never send `temperature`, `topP` or `topK` — current Claude models reject
   non-default sampling parameters.
2. Never send `thinking: { type: "disabled" }` — that is a 400 on Claude Opus 5.5.
   "Off" means *omitting* the field. `thinking` goes to Anthropic only.
3. Anthropic structured output needs `method: "jsonSchema"`. LangChain's default
   (`functionCalling`) forces `tool_choice`, which current Claude models reject.

Model ids change often. Don't hardcode one you haven't verified — `npm run models`
asks the provider.

## Style

- TypeScript strict. No `any` in `src/` except at provider boundaries in `model.ts`.
- Comments explain *why*, not *what*. The layer comments at the top of each file
  are load-bearing documentation — keep them accurate.
- Tool descriptions are prompts. Treat wording changes there as behaviour changes.
