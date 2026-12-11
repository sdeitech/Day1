---
description: Run the free checks (typecheck + 52 offline tests) and report what broke
---

Run the project's free verification, in this order, and stop at the first failure:

```bash
npm run typecheck
npm test
```

Then report:

- Typecheck: clean, or the exact errors with `file:line`.
- Tests: the pass/fail counts, and for any failure the suite name, the assertion
  that failed, and expected vs actual.

If everything passes, say so in one line and note the test count — do not pad it
out. Do **not** run `npm run test:routing`; that one bills the user's API key and
needs their explicit go-ahead.
