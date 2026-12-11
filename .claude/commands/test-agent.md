---
description: Run the unit tests and, if a Gemini key is set, a scripted end-to-end conversation
---

1. Run `npm test` and report pass/fail counts. Fix any failure before continuing.
2. If `GEMINI_API_KEY` is set in `.env`, run `node scripts/e2e.js`. It sends a scripted clinic booking and a flower order through the real model. Report which agents answered, which tools ran, and whether both bookings got IDs.
3. If you hit a Gemini 429, wait for the `retryDelay` and say that it is the free-tier rate limit, not a bug.
