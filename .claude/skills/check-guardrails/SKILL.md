---
name: check-guardrails
description: Audit the agent's deterministic guardrails for gaps before shipping. Use when asked to check guardrails, verify safety rules, confirm the agent cannot double-book or book without confirmation, review what stops a bad tool call, or after adding a tool, a commit action, or a new guard code.
---

# Check Guardrails

Audits the deterministic layer of this repo. The question this skill answers is:
**what currently stops the agent from doing something irreversible and wrong?**

A guardrail only counts if it is enforced in `deterministic/guardrails.ts`. A rule
that exists only as prompt text in `intelligence/prompts.ts` is a *suggestion* —
the model can talk itself out of it. Flag those as gaps.

## Procedure

Work through all six steps and report findings as a table. Do not stop at the
first problem.

### 1. Inventory what exists

```bash
grep -n "^  | \"" src/agent/deterministic/guardrails.ts   # the GuardCode union
grep -n "COMMIT_RULES" -A 6 src/agent/deterministic/guardrails.ts
```

List every guard code and every entry in `COMMIT_RULES`.

### 2. Every irreversible tool is covered

An irreversible tool is one that mutates `execution/*/data.ts` — it pushes to
`APPOINTMENTS`, `FLOWER_ORDERS`, or sets `slot.taken = true`.

```bash
grep -rn "\.push(\|\.taken = true" src/agent/execution/*/tools.ts
```

Every tool that does this **must** appear in `COMMIT_RULES` with a prerequisite.
A commit tool missing from `COMMIT_RULES` is the most serious finding there is:
it can be called with invented ids and no confirmation.

### 3. The gate is actually wired in

```bash
grep -n "checkToolCall" src/agent/execution/runTools.ts
grep -rn "ToolNode" src/agent/graph.ts
```

`checkToolCall` must be called for **every** tool call in `runTools.ts`, and
`graph.ts` must NOT use LangGraph's prebuilt `ToolNode` — that would execute
calls without passing the guardrails.

### 4. The one-result invariant holds

Read `src/agent/execution/runTools.ts`. Every branch of the loop — blocked,
unknown tool, thrown error, success — must `push` exactly one `ToolMessage` with
the call's `tool_call_id`. A `continue` that skips the push leaves an unanswered
`tool_call`, which the API rejects on the next turn.

### 5. Guards are ordered correctly

In `checkToolCall`, cheap structural checks must come before expensive or
state-dependent ones, and argument validation must run **before** the commit
checks — never validate arguments after deciding to allow a commit.

Expected order: `UNKNOWN_TOOL` → `OUT_OF_DOMAIN` → argument validation →
prerequisite → confirmation → duplicate.

### 6. Every guard has a test

```bash
npm test 2>&1 | tail -8
for c in UNKNOWN_TOOL OUT_OF_DOMAIN MISSING_PREREQUISITE UNCONFIRMED_COMMIT INVALID_ARGUMENT DUPLICATE_COMMIT UNSAFE_CONTENT; do
  printf '%-22s %s\n' "$c" "$(grep -c "$c" tests/guardrails.test.ts)"
done
```

Any code with a count of 0 is untested. Also check the *negative* cases exist:
a guard that only ever blocks is as broken as one that never blocks, so there
must be at least one test asserting `ALLOWED` for a legitimate call.

### 7. Safety screening has no false-positive blind spot

`deterministic/safety.ts` is pattern-based, so audit it from both directions:

- Every detection pattern needs a test that it FIRES, and the suite needs
  near-miss cases proving it stays quiet ("I'm dying to get this tooth fixed").
- Watch for domain collisions: this is a dental clinic, so `/fitting/` means
  fitting a crown, not a seizure. Scan new patterns for words with an innocent
  meaning in a clinic or florist context.
- Check inflections. `end my life` does not match "ending my life"; `face
  drooping` does not match "face is drooping". Both were real bugs.
- Confirm the emergency path does NOT block a turn. It must prepend guidance and
  let the booking continue.
- Verify helpline numbers are real and current before accepting a change to them.

## Known gaps to check for specifically

These are the failure modes this agent is prone to:

- **Prompt-only rules.** Read `intelligence/prompts.ts` for phrases like "only
  call", "never", "always confirm". Each one is a candidate guardrail. Ask: could
  this be enforced in code instead? If yes, it is a gap.
- **A failed lookup counting as a prerequisite.** `lastSuccessfulCall` must skip
  results whose JSON contains `error` or `blocked`.
- **Same-turn commit.** The confirmation guard works by requiring a human turn
  *after* the lookup. Verify `hasUserTurnAfter` is still called.
- **Duplicate detection by fingerprint.** `runTools.ts` must tag successful
  commits with `guard_fingerprint`, or G6 silently never fires.

## Reporting

```
| Guard | Enforced in code | Tested | Finding |
|-------|------------------|--------|---------|
```

End with a plain verdict: either "no gaps found" or a numbered list of gaps in
severity order. If you found a missing guardrail, offer to add it **with its
test** — never add one without the other.
