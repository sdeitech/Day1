# Day 1: Interactive Multi-Tool AI Agent (Node.js + TypeScript)

- **Folder**: `/Users/amitkumar/MD360/ai-training-agent`
- **Git Branch**: `amitkumar-sdd` (`git@github.com:sdeitech/Day1.git`)

Standalone AI training project demonstrating how an **Interactive AI Agent** replaces traditional static web forms using **intent detection, interactive follow-up questioning, tool/function calling, and JSON database persistence**.

---

## 1. Use Cases Covered

1. **Clinical Appointment Booking (Healthcare)**
   - Replaces a static appointment form with conversational slot-filling (`patientName`, `service`, `date`, `time`, optional `phone`).
   - Tools: `get_clinic_slots`, `book_clinic_appointment`, `list_clinic_appointments`, `cancel_clinic_appointment`.
   - Enforces double-booking prevention on `(date, time)` and dynamically updates open slots.
2. **Florist Bouquet Ordering (Multi-Tool Intent Routing)**
   - Demonstrates that a single agent routes to different domain tools based on user intent (`order_flowers`, `list_flower_orders`) and persists orders separately in `data/db.json`.

---

## 2. How It Works (Architecture)

- [`src/agent.ts`](src/agent.ts) — Multi-turn `InteractiveAgent` loop: tracks conversation history, calls LLM, executes requested tool calls, feeds tool outputs back, and returns final grounded confirmation.
- [`src/tools.ts`](src/tools.ts) — JSON-schema tool definitions and deterministic TypeScript handlers for Clinic and Florist actions.
- [`src/llm.ts`](src/llm.ts) — Pluggable provider layer supporting **Google Gemini** (`GEMINI_API_KEY`), **OpenAI** (`OPENAI_API_KEY`), **Ollama** (`OLLAMA_MODEL`), and a built-in **Local Demo Simulator** (runs out of the box with zero API key).
- [`src/db.ts`](src/db.ts) — Persists appointments (`APT-001`, ...) and flower orders (`FLR-001`, ...) to `data/db.json`.
- [`src/server.ts`](src/server.ts) & [`src/ui.ts`](src/ui.ts) — Web Chat UI + Live Tool Execution Trace + Live Database Viewer (`http://localhost:3001`).
- [`src/cli.ts`](src/cli.ts) — Interactive terminal chat (`npm start`) with `db`, `reset`, and `exit` commands.

---

## 3. How to Use

```bash
cd /Users/amitkumar/MD360/ai-training-agent

# 1. Run unit & workflow tests
npm test

# 2. Launch Web Chat UI (recommended for demo)
npm run web
# Open http://localhost:3001

# 3. Or launch Terminal CLI
npm start
```

### Optional Live LLM Setup
Copy `.env.example` to `.env` and configure **one** provider:
- **Gemini**: `GEMINI_API_KEY=...`
- **OpenAI**: `OPENAI_API_KEY=...`
- **Ollama**: `ollama pull qwen2.5:3b` and set `OLLAMA_MODEL=qwen2.5:3b`

---

## 4. Test Coverage & Observed Results

`npm test` (`src/agent.test.ts`) verifies **4 / 4 tests passing**:
1. Asks interactive follow-up questions when fields are missing, then calls `book_clinic_appointment` and saves `APT-001` in `db.json`.
2. Prevents double-booking the same `(date, time)` clinic slot and updates `get_clinic_slots` availability.
3. Routes florist intent to `order_flowers` and stores a separate `FLR-001` order record.
4. Cancels an existing appointment by ID (`APT-001` -> `status: 'cancelled'`).
