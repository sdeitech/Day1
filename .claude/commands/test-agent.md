---
description: Run the unit tests and, if a Gemini key is set, a scripted end-to-end conversation
---

1. Run `npm test` and report pass/fail counts. Fix any failure before continuing.
2. If `GEMINI_API_KEY` is set in `.env`, run `npm run e2e`. It books a room and a dinner table (with a peanut allergy) through the real model. Report which agents answered, which tools ran, whether both bookings got IDs, and whether `kitchen_alert` was true.
3. If you hit a Gemini 429, say that it is the free-tier rate limit, not a bug. The client already retries and switches models.
