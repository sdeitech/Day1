---
name: add-booking-domain
description: Add a new bookable domain to this agent (restaurant tables, salon slots, cab rides, tickets) without breaking the three-layer architecture. Use when asked to add a third booking type, extend the agent to a new service, support another vertical, or wire up a new set of tools alongside clinic and flowers.
---

# Add a Booking Domain

This agent routes between `clinic` and `flowers`. Adding a third domain touches
all three layers, in a fixed order. Do them in this order — the tests you write
in step 1 tell you when the rest is right.

Worked example below adds `restaurant`. Substitute your own.

## 0. Decide it is really a domain

A new domain is warranted when it has its **own tools and its own booking
system**. If the request is "also handle orchids", that is catalogue data in the
existing flower domain, not a new domain. Adding a domain the router cannot
reliably distinguish makes routing *worse* for the existing two.

## 1. Write the routing cases first (`tests/cases.ts`)

The dataset is the spec. Before any implementation:

```ts
{ id: "restaurant-dinner", query: "Table for four on Friday at 8pm",
  expect: ["restaurant"], probes: "clear booking intent" },
{ id: "tricky-table-vs-clinic", query: "I need a table — my back is killing me after the floor",
  expect: ["clinic"], probes: "'table' vocabulary, medical intent", tricky: true },
```

Add at least one **tricky** case that pits the new domain's vocabulary against
an existing one. That is where routing quality actually gets decided.

## 2. Execution layer — `src/agent/execution/restaurant/`

Copy the shape of `execution/flowers/`:

- **`data.ts`** — exported types, seed arrays, and a mutable array for bookings.
  Keep it deterministic; derive dates from `new Date()` with offsets.
- **`tools.ts`** — narrow tools returning `JSON.stringify(...)`. Follow the
  existing naming convention: `restaurant_<verb>_<noun>`, snake_case.

Give the domain a **lookup → check → commit** shape, matching the others:

| Role | Clinic | Flowers | Restaurant |
|---|---|---|---|
| browse | `clinic_find_doctors` | `flowers_browse_catalog` | `restaurant_find_venues` |
| verify | `clinic_check_availability` | `flowers_check_delivery` | `restaurant_check_tables` |
| **commit** | `clinic_book_appointment` | `flowers_place_order` | `restaurant_reserve_table` |

Tools must stay dumb: no deciding what runs next, and always return a `hint` or
`error` string on failure so the model can recover.

## 3. Register it

`src/agent/execution/registry.ts`:

```ts
export const DOMAINS = ["clinic", "flowers", "restaurant", "both", "smalltalk", "unclear"] as const;
```

Add the `case "restaurant":` branch to `toolsForDomain`, and add the tools to
`ALL_TOOLS`. The `switch` is exhaustive over `Domain`, so **TypeScript will
error until every branch is handled** — let `npm run typecheck` guide you.

Note `"both"` currently means "clinic + flowers". With three domains that name
no longer makes sense; either extend it to the union of all, or replace it with
a `string[]` of active domains. Say which you chose.

## 4. Deterministic layer — guardrails

In `deterministic/guardrails.ts`, add the commit rule:

```ts
restaurant_reserve_table: { prerequisite: "restaurant_check_tables", label: "table reservation" },
```

**This is not optional.** Without it, `restaurant_reserve_table` is reachable
with invented ids and no user confirmation — G3 and G4 simply will not fire.

Check whether `validateArguments` needs new field rules (a party size must be a
positive integer; a time must parse). Add them there, not in the tool.

## 5. Intelligence layer — prompts

In `intelligence/prompts.ts`:

- Add the domain to `ROUTER_PROMPT`, including its *typical signals* and at
  least one line disambiguating it from the existing domains.
- Add a `RESTAURANT_POLICY` with its tool path, and a `case` in
  `systemPromptFor`.

Keep the shared rules block — it carries the confirm-before-commit instruction.

## 6. Verify

```bash
npm run typecheck && npm test
```

Then add guardrail tests for the new commit tool in `tests/guardrails.test.ts`
(prerequisite missing, unconfirmed, duplicate) — reuse the existing helpers.

Finally, with the user's permission, run the live eval:

```bash
npm run test:routing
```

Watch the **confusion** line in the summary. If the new domain is stealing cases
from an existing one, fix it in `ROUTER_PROMPT`'s disambiguation lines, not by
loosening the test expectations.

## Checklist

- [ ] Routing cases written first, including a tricky one
- [ ] `data.ts` + `tools.ts` with lookup → check → commit
- [ ] Registered in `DOMAINS`, `toolsForDomain`, `ALL_TOOLS`
- [ ] `COMMIT_RULES` entry for the irreversible tool
- [ ] Argument validation for any new field shapes
- [ ] Router prompt signals + domain policy
- [ ] Guardrail tests for the new commit tool
- [ ] `npm run typecheck && npm test` clean
- [ ] Decided what `"both"` means now
