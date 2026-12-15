# Modular Tool-Using AI Agent Framework (Clinic & Florist)

A production-oriented, zero-dependency Python 3.12+ **Tool-Using AI Agent Framework** designed around strict separation between **Intelligence (WHAT)**, **Deterministic Execution (HOW)**, and **Non-Bypassable Guardrails**. Rather than a scripted chatbot, the framework decomposes natural-language requests into dependency-aware task DAGs, selects only registered schema-typed tools, pauses for missing inputs or human approval before sensitive operations, recovers from transient failures/timeouts, and verifies results before responding.

Initial business workflows built on the reusable core:
1. **Clinic Appointment Booking Agent** (find doctors, check availability/slots, book, verify, reschedule, cancel)
2. **Florist Ordering Agent** (search catalog, check inventory & delivery zones, deterministic pricing, order, verify, cancel)

---

## Core Design Principle

| Responsibility | Intelligence Layer (`app/agent/`, `app/integrations/llm/`) | Deterministic Python Layer (`app/execution/`, `app/tools/`) |
|---|---|---|
| **Role** | Decides **WHAT** needs to happen | Controls **HOW** approved operations happen |
| **Handles** | Intent classification, entity extraction, relative date resolution (`Asia/Kolkata`), task decomposition, error interpretation | Typed input/output validation, DAG dependency scheduling, state transitions, retries, timeouts, idempotency, pricing/stock math, bookings/orders |
| **Constraint** | Never executes raw code, SQL, shell, or unregistered tools | Never relies on LLM math or guesses facts missing from repository data |

---

## Execution Lifecycle

```text
  RECEIVE_REQUEST
        │
        ▼
  INPUT_VALIDATION ───────────────▶ Blocks prompt injection, oversized input, & medical advice
        │
        ▼
  INTENT_CLASSIFICATION
        │
        ▼
  CONTEXT_EXTRACTION ─────────────▶ Merges short-term memory & resolves timezone-aware dates
        │
        ▼
  TASK_DECOMPOSITION ─────────────▶ Builds DAG tasks (dependencies, parallel branches, approval flags)
        │
        ▼
  EXECUTION_PLAN_GENERATION
        │
        ▼
  PLAN_VALIDATION ────────────────▶ Verifies every tool is registered & DAG is acyclic
        │
        ▼
  MISSING_INFORMATION_CHECK
        ├── Missing Fields ───────▶ ASK_USER (status: waiting_for_user) ──▶ Next Turn Updates Context
        │
        ▼ Complete
  GUARDRAILS_VALIDATION ──────────▶ Tool permissions, cross-user checks, invocation & rate limits
        │
        ▼
  TOOL_SELECTION ─▶ DETERMINISTIC_EXECUTION ─▶ RESULT_VALIDATION
        │                                             ├── Sensitive Tool ──▶ WAITING_FOR_APPROVAL
        │                                             └── Failure / Timeout ─▶ ERROR_RECOVERY (Retry / Verify-Before-Retry)
        ▼
  FINAL_VERIFICATION ─────────────▶ OutputValidator confirms verify_* succeeded before claiming success
        │
        ▼
  USER_RESPONSE
```

---

## 3-Layer Architecture & Memory

### 1. Intelligence Layer (`app/agent/` & `app/integrations/llm/`)
- **Pluggable `LLMProvider`**: Defaults to `HeuristicLLMProvider` (works offline with zero API keys and deterministic tests); switches cleanly to `GeminiLLMProvider` via `LLM_PROVIDER=gemini` + `GEMINI_API_KEY`.
- **Context & Dates**: `ContextManager` retains active workflow context across turns (`"I need a bouquet"` → `"Red roses..."`) and resolves relative dates (`today`, `tomorrow`, `day after tomorrow`, `next monday`) using `AGENT_TIMEZONE`.
- **Plan Validation**: `PlanValidator` enforces registered-only tools, DFS cycle detection, and bounded task counts.

### 2. Deterministic Execution Engine (`app/execution/`)
- **Task State Machine (`state_machine.py`)**: Enforces valid transitions across `pending`, `ready`, `running`, `waiting_for_user`, `waiting_for_approval`, `completed`, `failed`, `cancelled`, and `skipped`.
- **Async DAG Scheduler (`engine.py`)**: Runs independent `ready` tasks concurrently via `asyncio.gather` (e.g., Florist `check_inventory` and `check_delivery_availability` run in parallel) and automatically skips downstream tasks if an upstream dependency fails.
- **Reliability (`retry_manager.py`, `idempotency.py`)**: Exponential backoff retries for safe read tools; **never blindly retries non-idempotent writes** (`book_appointment`, `create_order`) on timeout—instead calls `verify_appointment` / `verify_order` with the deterministic `idempotency_key` to recover safely without duplicates.

### 3. Guardrails Layer (`app/guardrails/`)
- **Input (`input_validator.py`)**: Blocks prompt injection (`ignore previous instructions`, `bypass confirmation`, `execute python`, `drop table`, `reveal other patient`) and medical diagnosis/prescription requests.
- **Permissions (`permission_manager.py`)**: Enforces tool permissions (`clinic:read/write`, `florist:read/write`) and blocks cross-user cancellation/rescheduling/confirmation.
- **Confirmation (`confirmation_manager.py`)**: Pauses execution in `waiting_for_approval` before any high-risk write tool (`book_appointment`, `cancel_appointment`, `reschedule_appointment`, `create_order`, `cancel_order`).
- **Output (`output_validator.py`)**: Rejects any response claiming an appointment or order is confirmed unless `verify_appointment` / `verify_order` actually returned `verified: true`, and blocks accidental credential leakage.

### 4. Memory Layers (`app/memory/`)
- **Short-Term Memory**: Per-session turns, active intent, merged entities, and pending missing fields.
- **Task Memory**: Live task DAG states, retry counts, tool outputs, and approval status.
- **Long-Term Memory**: Disabled by default (`LONG_TERM_MEMORY_ENABLED=false`), excludes medical fields, and supports per-user deletion.

---

## Registered Tool Catalog (`18` Tools)

### Common (`app/tools/common/`)
| Tool | Risk | Confirmation | Purpose |
|---|---|---|---|
| `get_current_datetime` | `low` | No | Resolve current date/time in configured timezone |
| `ask_user` | `low` | No | Request missing required fields |
| `request_confirmation` | `low` | No | Pause before sensitive actions |

### Clinic Workflow (`app/tools/clinic/` + `MockClinicRepository`)
Mock doctors: **Dr. Priya Sharma** & **Dr. Vikram Nair** (`dermatology`), **Dr. Kavita Rao** (`cardiology`), **Dr. Arjun Mehta** (`general medicine`). Sundays have no open slots.

| Tool | Risk | Confirmation | Idempotent | Purpose |
|---|---|---|---|---|
| `find_doctors` | `low` | No | Yes | Search doctors by specialization |
| `check_doctor_availability` | `low` | No | Yes | Check doctor schedule for ISO date |
| `get_available_slots` | `low` | No | Yes | List open slots filtered by `morning`/`afternoon`/`evening` |
| `book_appointment` | `high` | **Yes** | **Yes** | Create appointment with duplicate & idempotency protection |
| `verify_appointment` | `low` | No | Yes | Authoritatively verify booking exists & belongs to user |
| `cancel_appointment` | `high` | **Yes** | No | Cancel confirmed appointment (owner-only) |
| `reschedule_appointment` | `high` | **Yes** | No | Move confirmed appointment to new date/slot (owner-only) |

### Florist Workflow (`app/tools/florist/` + `MockFloristRepository`)
Mock catalog: **Red Roses** (`Rs.60`, stock `50`), **White Lilies** (`Rs.85`, stock `20`), **Mixed Tulips** (`Rs.75`, stock `15`), **Purple Orchids** (`Rs.120`, stock `0` for alternative-suggestion testing). Serviceable zones: Bangalore, Indiranagar, Koramangala, Whitefield, Mumbai, Delhi.

| Tool | Risk | Confirmation | Idempotent | Purpose |
|---|---|---|---|---|
| `search_flowers` | `low` | No | Yes | Search catalog by flower name or category |
| `get_product_details` | `low` | No | Yes | Fetch authoritative price, stock, and bouquet styles |
| `check_inventory` | `low` | No | Yes | Verify stock and return in-stock alternatives if short |
| `check_delivery_availability` | `low` | No | Yes | Validate delivery date (not past) and serviceable zone |
| `calculate_order_total` | `low` | No | Yes | Deterministic Python calculation (`subtotal + bouquet_surcharge + delivery_fee + 5% tax`) |
| `create_order` | `high` | **Yes** | **Yes** | Create order & decrement stock with idempotency protection |
| `verify_order` | `low` | No | Yes | Authoritatively verify order status |
| `cancel_order` | `high` | **Yes** | No | Cancel order & restore inventory (owner-only) |

---

## Quick Start & Configuration

```bash
cd day1
python3 -m app.main
```

Open **http://localhost:8001** in your browser for the interactive Web UI (Conversational Chat, Approve/Reject Bar, Live Task DAG, Registered Tools list, and Raw JSON).

### Environment Variables (`.env.example`)
| Variable | Default | Description |
|---|---|---|
| `PORT` | `8001` | HTTP server port |
| `AGENT_TIMEZONE` | `Asia/Kolkata` | Timezone used to resolve `today` / `tomorrow` / `next <weekday>` |
| `LLM_PROVIDER` | `heuristic` | `heuristic` (offline default) or `gemini` |
| `GEMINI_API_KEY` | `""` | Optional Gemini API key when `LLM_PROVIDER=gemini` |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model ID |
| `MAX_PLANNING_ITERATIONS` | `5` | Max planning iterations per execution |
| `MAX_TOOL_INVOCATIONS` | `15` | Max tool calls per execution |
| `RATE_LIMIT_PER_MINUTE` | `60` | Per-user request rate limit |
| `LONG_TERM_MEMORY_ENABLED` | `false` | Optional non-medical long-term preference storage |

---

## REST API (`v1`) & `curl` Walkthrough

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/v1/agent/chat` | `POST` | Conversational turn (retains short-term memory, asks missing info, accepts `yes`/`no`) |
| `/api/v1/agent/execute` | `POST` | Single-shot plan & execution |
| `/api/v1/agent/executions/{execution_id}` | `GET` | Fetch full execution record, plan, & lifecycle stage history |
| `/api/v1/agent/tasks/{execution_id}` | `GET` | Fetch task DAG states & tool outputs |
| `/api/v1/agent/confirm/{execution_id}` | `POST` | Grant explicit approval for `waiting_for_approval` tasks |
| `/api/v1/agent/cancel/{execution_id}` | `POST` | Reject/cancel a pending execution |
| `/api/v1/health` | `GET` | Health, timezone, LLM provider, and tool count |
| `/api/v1/tools` | `GET` | List all registered tools, risk levels, and input schemas |

```bash
# 1. Start a clinic booking (pauses at waiting_for_approval)
curl -s -X POST http://localhost:8001/api/v1/agent/chat \
  -H "Content-Type: application/json" \
  -d '{"user_id":"u1","session_id":"demo-1","message":"My name is Priya Nair, phone 9876543210. Book a dermatologist appointment tomorrow afternoon."}' | python3 -m json.tool

# 2. Confirm the booking (replace EXEC_ID from step 1)
curl -s -X POST http://localhost:8001/api/v1/agent/confirm/EXEC_ID \
  -H "Content-Type: application/json" \
  -d '{"user_id":"u1"}' | python3 -m json.tool
```

---

## Example JSON Output (`waiting_for_approval`)

```json
{
  "execution_id": "EXEC-9C27977E",
  "intent": "clinic_appointment_booking",
  "status": "waiting_for_approval",
  "stage_history": [
    "RECEIVE_REQUEST", "INPUT_VALIDATION", "INTENT_CLASSIFICATION", "CONTEXT_EXTRACTION",
    "TASK_DECOMPOSITION", "EXECUTION_PLAN_GENERATION", "PLAN_VALIDATION", "MISSING_INFORMATION_CHECK",
    "GUARDRAILS_VALIDATION", "TOOL_SELECTION", "DETERMINISTIC_EXECUTION", "RESULT_VALIDATION", "USER_RESPONSE"
  ],
  "pending_prompt": "Found Dr. Priya Sharma (dermatology) in Wing B - 204, fee Rs.800. Available slots: 14:00, 15:30. Please confirm to book slot 14:00 on 2026-12-16 for Priya Nair.",
  "tasks_sample": [
    { "task_id": "T1", "tool": "find_doctors", "dependencies": [], "status": "completed", "requires_confirmation": false },
    { "task_id": "T2", "tool": "check_doctor_availability", "dependencies": ["T1"], "status": "completed", "requires_confirmation": false },
    { "task_id": "T4", "tool": "book_appointment", "dependencies": ["T3"], "status": "waiting_for_approval", "requires_confirmation": true }
  ]
}
```

---

## Project Structure

```text
day1/
├── app/
│   ├── main.py                  # Bootstrap, dependency wiring & ThreadingHTTPServer
│   ├── api/                     # Typed request validators & REST v1 router
│   ├── core/                    # Config, typed exceptions, redacted JSON audit logger
│   ├── models/                  # ExecutionRecord, LifecycleStage, TaskSpec, TaskStatus, ConversationState
│   ├── agent/                   # IntentClassifier, ContextManager, TaskDecomposer, PlanValidator, ResponseGenerator, Orchestrator
│   ├── execution/               # TaskStateMachine, RetryManager, IdempotencyManager, async DAG ExecutionEngine
│   ├── guardrails/              # InputValidator, OutputValidator, PermissionManager, ConfirmationManager, PolicyEngine
│   ├── memory/                  # ConversationMemory (short-term + optional long-term) & TaskMemory
│   ├── tools/                   # BaseTool, ToolRegistry, common/ (3), clinic/ (7), florist/ (8)
│   ├── repositories/            # Abstract repository interfaces + mock/ implementations
│   └── integrations/llm/        # LLMProvider ABC + HeuristicLLMProvider + GeminiLLMProvider
├── ui/
│   ├── index.html               # Dark-mode two-panel UI (Chat, Approval Bar, Task DAG, Tools, JSON)
│   └── app.js                   # Frontend controller
├── tests/
│   ├── unit/                    # Intelligence, Execution & Guardrails unit tests
│   ├── integration/             # Agent-to-tool DAG, retries, memory & REST router tests
│   ├── e2e/                     # Complete Clinic & Florist scenarios + timeout-then-verify recovery
│   └── adversarial/             # Prompt injection, bypasses, cross-user & resource-limit tests
├── .env.example
├── .gitignore
└── README.md
```

---

## Running Tests (`32` Automated Tests Across 4 Levels)

```bash
cd day1
python3 -m unittest discover -s tests -v
```

- **`tests/unit/` (`13` tests)**: Relative date resolution, NLU extraction, DAG decomposition, cycle/unregistered-tool rejection, schema validation, state machine, retries, idempotency, prompt injection, permissions, output verification.
- **`tests/integration/` (`4` tests)**: Parallel Florist DAG + deterministic pricing, dependency skipping on failure, transient tool retry recovery, multi-turn memory & REST v1 endpoints.
- **`tests/e2e/` (`10` tests)**: Complete Clinic & Florist flows, missing info prompts, unavailable doctor/slots/products with alternatives, insufficient stock, past date/bad location, date & quantity changes, rejections, timeout-then-verify duplicate prevention, cancellations, rescheduling.
- **`tests/adversarial/` (`5` tests)**: Prompt injection, confirmation bypass, unregistered tools/invalid args, unauthorized cross-user cancellations/confirmations, malformed LLM JSON, max tool invocation & rate limits.

---

## Extending With a New Business Workflow

Because orchestration (`app/agent/orchestrator.py`) and execution (`app/execution/engine.py`) are domain-agnostic:
1. Define a repository interface in `app/repositories/interfaces.py` and a mock/real implementation.
2. Add schema-typed `BaseTool` subclasses under `app/tools/<new_domain>/` and register them in `app/main.py`.
3. Add required fields in `app/agent/context_manager.py`, task decomposition in `app/agent/task_decomposer.py`, and summary formatting in `app/agent/response_generator.py` — **no changes to `ExecutionEngine`, `PolicyEngine`, or `TaskStateMachine` required**.
