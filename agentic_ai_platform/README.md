# Universal Agentic AI Platform (Flask)

An agent with a browser chat page (open `http://127.0.0.1:5000/`) and a REST API. It answers general questions,
works out what the user wants, asks for missing details, pulls live data through
registered tools, and runs bookings only after an explicit confirmation.

## Status

| Plan phase | State |
|---|---|
| 1. Core foundation (Flask, LLM abstraction for OpenAI + Claude, orchestrator, intent detection, structured responses, conversation state) | Done |
| 2. Tool registry + live data (weather, currency, news), validation | Done. News needs `NEWS_API_KEY` (newsapi.org) |
| 3. Entity extraction, clarification, multi-turn context, planning, resumable tasks | Done |
| 4/5. Restaurant and clinic workflows (search → choose → confirm → book → verify) | Workflow done; runs against a **sandbox provider** |
| 6/7. Hotels and travel, Celery, auth hardening, monitoring, deployment | Not started. Hotel, travel and shopping requests are recognised and answered with "not available yet" |

**General questions** (explanations, writing, code, math) are answered by the LLM from its own knowledge.
There is no web search; live data comes only from the registered tools (weather, currency, news).

**Sandbox bookings:** no real restaurant or clinic API is connected yet. `app/integrations/restaurant_api.py`
and `healthcare_api.py` return test availability and honour idempotency keys the way a real provider must. Every sandbox response
says that no real reservation was made. To go live, add a provider class with the same `search / book / verify`
methods and register it in `app/services/agent_service.py`.

## Quick start

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env      # then set OPENAI_API_KEY and/or ANTHROPIC_API_KEY, and NEWS_API_KEY
python run.py             # http://localhost:5000
pytest -q                 # offline: fake LLM + mocked HTTP
```

```bash
curl -s localhost:5000/api/v1/agent/chat -H 'Content-Type: application/json' \
  -d '{"user_id":"user_123","message":"What is the weather in Chandigarh right now?"}'
```

Pass the returned `conversation_id` on later messages to continue the same conversation.

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/agent/chat` | `{user_id, message, conversation_id?, llm_provider?}` → agent response |
| POST | `/api/v1/agent/execute` | `{conversation_id, task_id, user_id, confirm}`: approve or decline a pending booking |
| GET | `/api/v1/agent/status/<task_id>?user_id=` | Task state |
| GET | `/api/v1/agent/tools` | Registered tools with input schemas |
| POST | `/api/v1/conversations` | `{user_id}` → new conversation |
| GET | `/api/v1/conversations/<id>?user_id=` | History plus active task |
| GET | `/api/v1/health` | Health check |

`execution_status` takes one of these values: `clarification_required`, `confirmation_required`, `executing`, `completed`, `failed`, `cancelled`.
When `API_KEYS` is set, every endpoint except `/health` requires an `X-API-Key` header.

## Architecture

The layout follows section 7 of the project plan.

```
app/
  routes/                 Flask endpoints only (agent, conversations, health, docs)
  agent/
    orchestrator.py       Coordinates one turn: understand → decide → plan → act → respond
    intent_detector.py    One LLM call with structured output: intent, details, chosen option
    decision_engine.py    Routes the turn: continue task, new task, side question, cancel, confirm
    planner.py            Task catalog (fields, questions, tools) + next step; the LLM cannot skip steps
    execution_manager.py  Runs tools for a task; bookings only after confirmation, with idempotency
    response_generator.py Answers from live tool data or LLM knowledge; fixed templates for bookings
  llm/                    base_provider (interface), openai_provider, claude_provider, model_manager (fallback)
  tools/                  tool_registry (Tool contract + registry), tool_executor (validate, gate, audit),
                          weather/, currency/, news/, restaurant/, healthcare/
  integrations/           base_integration (HTTP + retries, sandbox store), weather_api, currency_api,
                          news_api, restaurant_api, healthcare_api
  memory/                 conversation_memory (conversations + in-memory/Redis store), task_state, context_manager
  validators/             request_validator (request bodies, API key + rate limit, field values),
                          response_validator (response format, booking verification)
  services/               agent_service (wires everything), conversation_service
  static/index.html       Chat UI
database/
  models.py               Permanent records: audit_records (every tool run) and bookings (confirmed bookings)
  migrations/             Alembic migrations (`alembic upgrade head`)
```

Conversation and task state lives in Redis (or memory in development). The database keeps the long-term
records. Development uses SQLite (created automatically); production sets `DATABASE_URL` to MySQL or
PostgreSQL, installs the driver (`psycopg[binary]` or `pymysql`), and runs `alembic upgrade head`.

API docs: Swagger UI at `/api/docs`, OpenAPI spec at `/api/v1/openapi.json`, both generated from the Pydantic models.
The `travel/` tools folder from the plan comes with Phase 6.

**Adding a module** (for example, hotels): add an integration in `integrations/`, its tools under `tools/`,
register them in `services/agent_service.py`, and add a `TaskType` in `agent/planner.py`.
The orchestrator does not change.

## Deterministic answers

The same request gets the same answer:

- **Live data** (weather, currency, news), **booking steps** and **fixed messages** come from code templates; no LLM writes them.
- **Understanding the request** (intent detection) runs at `temperature=0` with a fixed `seed` (`OPENAI_TEMPERATURE`, `OPENAI_SEED`;
  gpt-5.x needs `OPENAI_REASONING_EFFORT=none` for this). Its output is structured and then checked by code.
- **General answers** are stored the first time: the same question in the same conversation context returns the stored
  answer (30 days, keyed on model + prompt + conversation; the prompt includes today's date).
- Claude Opus 5.5 has no temperature setting; with `LLM_PROVIDER=claude`, only the stored answers and templates are fixed.

## Safety rules and where they are enforced

- **Only registered tools run.** `ToolExecutor` refuses unknown names and validates input against the tool's Pydantic model. The LLM never produces code or URLs.
- **Explicit confirmation.** Side-effecting tools must declare `requires_confirmation`, and the registry rejects them otherwise. Execution happens only on a plain "yes" in chat (matched by a regex, not the LLM's reading) or on `POST /execute` with `confirm: true`.
- **No duplicate bookings.** Each conversation and task runs under a lock. The task ID is the idempotency key, and the executor caches successful side-effect results, so replaying a request returns the original booking.
- **No unverified success claims.** The booking tools read the booking back from the provider. Anything not verified is reported as "not confirmed".
- **Retries** apply only to GET requests. Bookings are never retried automatically.
- **Secrets** come from environment variables (`.env` is git-ignored). Every tool execution writes an audit log line on the `audit` logger and an `audit_records` row in the database.
- **Ownership.** Conversations and tasks are scoped to `user_id`. A request for another user's conversation or task gets a 404.

## Design notes

- **Custom orchestration instead of a framework.** The plan calls for custom orchestration first. The booking flows need a fixed sequence (collect → search → choose → confirm → execute), which is easier to enforce in plain code than in a free-form tool-calling loop. Microsoft Agent Framework (`agent-framework` on pip) is worth evaluating in Phase 6 for multi-tool planning. Its Python SDK looked pre-release when reviewed, and its Anthropic package needs `--pre`. It could be wrapped as another `LLMProvider` or used for open-ended research tasks without changing this core.
- **Claude provider:** defaults to `claude-opus-5-5`, with structured outputs (`messages.parse`) and server-side refusal fallbacks (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). Set `CLAUDE_EFFORT` to trade speed against depth. Intent detection runs at `low` by default.
- **Live data providers:** Open-Meteo (weather, no key needed; the free tier is non-commercial only, so a commercial deployment needs a paid plan or another provider) and Frankfurter (ECB reference rates, published once per working day). Each sits behind a small integration class, so OpenWeather, NewsAPI and others can be added without touching the agent.
- **Production:** set `STATE_BACKEND=redis` so state is shared across workers, and run under gunicorn. In-memory state is for development only.
