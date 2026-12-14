---
name: gemini-free-tier
description: Rules for calling Google Gemini on a free API key from this project. Covers model choice, quota fallback, retries, deadlines and function-calling format. Use when changing src/gemini.js, switching models, or seeing 400/404/429/504 errors from Gemini.
---

# Gemini on a free key

- Endpoint: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`. The key goes in the `x-goog-api-key` header, never in URLs or logs.
- Function call parts arrive as `{ functionCall: { name, args, id? } }`. Reply in a `user` turn with `{ functionResponse: { name, id?, response: {...object...} } }`, in the same order as the calls.
- Append the model's `content` **unchanged** (it carries `thoughtSignature`s).
- **Model choice:** newest stable `gemini-X-flash`, then `flash-lite`, then the built-in defaults. Override with `GEMINI_MODEL`.
- **429:**
  - a short `retryDelay` means wait and retry;
  - `limit: 0`, a "per day" quota, or a delay longer than 30s means switch to the next model, which has its own quota.
- **Deadline:** every turn has `TURN_TIMEOUT_MS` (90s). Each request has `GEMINI_TIMEOUT_MS` (30s).
- **Errors to users** are generic. Google's raw error text goes only to the server log.
