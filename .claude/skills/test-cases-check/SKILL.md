---
name: test-cases-check
description: Audit test coverage for this booking agent and find the gaps. Use when asked to check test cases, review coverage, verify the tests actually test something, add test cases for routing or guardrails, or before shipping a change to the intelligence, deterministic, or execution layers.
---

# Test Cases Check

Audits whether this repo's tests actually prove the agent works. Coverage here
is not about line counts — it is about whether each layer's *failure modes* have
a case.

## The two test tiers

| Command | Cost | Proves |
|---|---|---|
| `npm test` | free, no key | Plumbing: tools, scoping, guardrails, graph |
| `npm run test:routing` | **costs tokens** | Intelligence: does it understand the query |

Never run `test:routing` without the user's explicit go-ahead — it bills their
key. `npm test` you can run freely.

## Procedure

### 1. Baseline

```bash
npm run typecheck && npm test 2>&1 | tail -8
```

Both must be clean before auditing anything. A failing suite is the finding.

### 2. Per-layer coverage

Check each layer has cases for its own failure modes:

**Execution** — for every tool in `execution/*/tools.ts`, is there a test for
both the happy path *and* each error branch it can return? Enumerate them:

```bash
grep -n "error:" src/agent/execution/*/tools.ts
```

Each distinct `error:` string should have a test asserting it fires.

**Deterministic** — every `GuardCode` needs a blocking test *and* the layer needs
at least one test asserting a legitimate call is `ALLOWED`. Also check boundary
cases: `CONFIDENCE_THRESHOLD` exactly, `MAX_TOOL_STEPS` exactly.

**Intelligence** — covered by `tests/cases.ts`, not by unit tests. See below.

### 3. The routing dataset is the real spec

```bash
grep -c "id:" tests/cases.ts
```

`tests/cases.ts` is where the agent's expected *understanding* is written down.
Check it covers:

- All five domains: `clinic`, `flowers`, `both`, `smalltalk`, `unclear`.
- **Tricky cases** — queries where vocabulary points one way and intent the
  other. These are the ones that actually test intelligence rather than keyword
  matching. "Something is blooming on my skin" must route to `clinic`. If there
  are fewer than three such cases, that is a gap.
- **Follow-ups** (`FOLLOW_UP_CASES`) — a bare "yes, book it" keeping the domain,
  and an explicit switch overriding it.
- **Ambiguous cases** using the `expect: [a, b]` array form. If every case has a
  single expected domain, the dataset is probably too easy.

### 4. Look for tests that cannot fail

Scan for assertions that would pass against broken code:

- `assert.ok(result)` on an object that is always truthy.
- Checking a tool returns *something* rather than the right thing.
- A guardrail test that does not assert the specific `GuardCode`.
- Tests that share mutable module state (`APPOINTMENTS`, `FLOWER_ORDERS`,
  `SLOTS`) and only pass in a given order. These arrays persist across tests in
  one process — a test that books a slot changes what later tests see.

### 5. Adding cases

Routing case — one entry in `tests/cases.ts`:

```ts
{
  id: "flowers-corporate",
  query: "Need something classy for a client's office opening, 400001",
  expect: ["flowers"],
  probes: "corporate occasion",
  tricky: true,
}
```

Guardrail case — one entry in `tests/guardrails.test.ts`. Build the conversation
with the helpers already in that file (`confirmedBookingConversation`,
`aiCalling`, `lookupOk`), assert the exact code via `codeOf(verdict)`.

Prefer adding a **failing** case first, then fixing the code.

## Reporting

Report as: what is covered, what is not, and the three highest-value cases to
add next with the reason each one matters. Offer to write them.
