# Day 1 — Conversational Booking Concierge Agent

One conversational AI agent supporting two runtime business environments (`clinical` and `flower_shop`), built with a multi-step **LLM + Tools + Guardrails + Persistence** loop, automatic **offline mock fallback**, a live web dashboard, and a terminal CLI.

| Business (`ENVIRONMENT`) | Name | Reference ID | Capabilities (Tools) |
| :--- | :--- | :--- | :--- |
| `clinical` | **Evergreen Wellness Clinic** | `APT-XXXXXX` | `list_providers`, `check_availability`, `book_appointment`, `lookup_appointment`, `reschedule_appointment`, `cancel_appointment` |
| `flower_shop` | **Petal & Stem Florist** | `ORD-XXXXXX` | `search_catalog`, `place_order`, `lookup_order`, `update_order`, `cancel_order` |

## Architecture
- **Agent Loop (`src/agent.js`)**: Sends business-scoped system prompt + conversation history + JSON tool schemas to OpenRouter (`nvidia/nemotron-3.5-super-vl:free` -> `nvidia/nemotron-3.5-lightning:free` -> `openrouter/free`), executes deterministic tool calls (`src/tools.js`), and automatically falls back to `src/mock-agent.js` on offline/timeout/rate-limit conditions.
- **Guardrails (`src/guardrails.js`)**: Input length & prompt-injection checks, argument validation (ISO dates, time slots, integer quantities, double-booking prevention), and PII phone masking in the Agent Activity Trace.
- **Persistence (`src/store.js`)**: Atomic JSON storage at `data/store.json` seeded with sample `APT-100201` and `ORD-500101`.

## Quick Start

```bash
npm install
cp .env.example .env   # Add OPENROUTER_API_KEY (optional; works offline in mock mode too)
npm start              # Web UI at http://localhost:3003
```

### Terminal CLI Mode
```bash
npm run cli                         # Clinical mode (auto/OpenRouter)
ENVIRONMENT=flower_shop npm run cli # Flower shop mode
node src/cli.js --mock              # Offline deterministic mock mode
```

## Verification
```bash
npm test
```
