# Clinic + Shop Booking Agent (LangGraph)

One conversational agent that handles **doctor appointments** and **shop orders** in a single agentic flow.

```
user ─▶ router ─┬─▶ clinic_agent ─┐
                ├─▶ shop_agent  ──┼─(tool call)─▶ approval ─▶ tools ─▶ back to same agent
                └─▶ general ─▶ END│               (human OK for book/order/cancel)
                                  └─(final answer)─▶ END
```

| Node | Role |
|---|---|
| `guardrail` | Rule-based input check (no LLM): prompt injection, abuse, medical emergency, too-long input → `refuse` |
| `refuse` | Fixed polite reply for blocked messages (see `agent/guardrails.py`) |
| `router` | LLM structured-output classifier → `clinic` / `shop` / `general`, or blocks `off_topic` / `unsafe` / `medical_advice` → `refuse` (sticky for short follow-ups like "yes", "10am") |
| `clinic_agent` | ReAct loop with `list_doctors`, `check_availability`, `book_appointment`, `list_my_appointments`, `cancel_appointment` |
| `shop_agent` | ReAct loop with `search_products`, `get_quote`, `place_order`, `get_order_status`, `cancel_order` |
| `approval` | `interrupt()` – human-in-the-loop before any booking / order / cancellation |
| `tools` | Executes tool calls, then returns to the agent that made them |

Conversation memory is kept per `thread_id` by a LangGraph checkpointer, so a user can book an appointment and then place an order in the same chat.

## Run

```bash
python -m venv .venv
.venv\Scripts\activate          # Windows
pip install -r requirements.txt
copy .env.example .env          # add your ANTHROPIC_API_KEY (or OpenAI, see file)
python main.py                  # chat
python main.py --graph          # print Mermaid diagram of the graph
```

Example chat:
```
You: I need a dentist tomorrow morning
You: 10am works, I'm Ravi, 9876543210, tooth pain
⚠️  Approval needed: book_appointment ... Approve? y
You: Also order 2 wireless mice to 12 MG Road, Indore, pay by UPI
⚠️  Approval needed: place_order ... Approve? y
You: What's the status of my order?
```

## Going to production
- Swap `agent/data.py` for your real DB / clinic-management / e-commerce APIs (tools signatures stay the same).
- Swap `InMemorySaver` for `SqliteSaver` / `PostgresSaver` for persistent conversations.
- Expose via FastAPI or LangGraph Platform; the interrupt/resume pattern in `main.py` maps directly to an HTTP "confirm" endpoint.
- Add a new domain (e.g. pharmacy) = new tools file + prompt + one node + one router label.
