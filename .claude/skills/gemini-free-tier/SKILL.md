---
name: gemini-free-tier
description: Rules for calling Google Gemini on a free API key from this project. Covers model choice, rate limits, retries and function-calling format. Use when changing src/gemini.js, switching models, or seeing 400/404/429 errors from Gemini.
---

# Gemini on a free key

- Endpoint: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`. Send the key in the `x-goog-api-key` header, never in logs.
- Body: `{ systemInstruction: { parts: [{ text }] }, contents: [...], tools: [{ functionDeclarations: [...] }] }`.
- Function call parts arrive as `{ functionCall: { name, args, id? } }`. Reply in a `user` turn with `{ functionResponse: { name, id?, response: {...object...} } }`, in the same order as the calls.
- Append the model's `content` to history **unchanged**. Gemini 2.5+/3 thinking models attach `thoughtSignature` and reject requests that drop it.
- **Model choice:** `src/gemini.js` lists models and picks the newest stable `gemini-X-flash`. Override with `GEMINI_MODEL`. `*-flash-lite` has the highest free-tier limits.
- **429 RESOURCE_EXHAUSTED:** read `retryDelay` from the error details and wait, up to `MAX_RETRY_WAIT_MS`. If quota is 0 for a model ("limit: 0"), try the next candidate model.
- Keep requests small: trim history (`MAX_HISTORY`), keep function declarations short, and don't add extra model calls per turn.
