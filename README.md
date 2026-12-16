# Day 1 — ConciergeAI: Multi-Business Conversational Assistant

A multi-turn conversational AI assistant built with **FastAPI**, **SQLite**, and **Google Gemini (`google-genai`) function calling** (with automatic offline rule-based fallback) serving two distinct businesses through a unified chat interface and live operations dashboard.

---

## 1. Businesses & Capabilities

| Business | Reference Prefix | Deterministic Tools |
|---|---|---|
| **Evergreen Wellness Clinic** | `APT-XXXXXX` | `list_services`, `check_availability`, `book_appointment`, `lookup_appointment`, `reschedule_appointment`, `cancel_appointment` |
| **Bloom & Co. Florist** | `ORD-XXXXXX` | `search_catalog`, `place_order`, `lookup_order`, `cancel_order` |

### Key Architecture Highlights
- **Deterministic Business Logic**: Slot conflict checks, service/catalog lookups, order total calculation, and reference ID generation (`APT-XXXXXX` / `ORD-XXXXXX`) run deterministically in SQLite (`app/tools.py`, `app/database.py`), never hallucinated by the LLM.
- **Required-Field Guardrails**: Before booking an appointment or placing an order, the agent ensures required details (`customer_name`, `phone`, `service`/`item_name`, `date`, `time_slot`/`delivery_address`, `quantity`) are collected.
- **Multi-Turn Session Memory & Offline Fallback**: Keeps up to 20 conversation turns per `session_id` and falls back to rule-based tool execution (`engine: "offline"`) if `GEMINI_API_KEY` is absent or unavailable.
- **Interactive Console UI (`static/index.html`)**: Live chat with quick prompts, Web Speech API voice dictation, KPI cards, searchable Appointments & Orders tables, Services/Catalog browser, and one-click Cancel/Book actions.

---

## 2. Project Structure

```text
day-1/
├── .env.example              # GEMINI_API_KEY, GEMINI_MODEL, DB_PATH
├── .gitignore
├── pytest.ini
├── requirements.txt
├── README.md
├── app/
│   ├── __init__.py
│   ├── database.py           # SQLite schema & seeded clinic services + florist catalog
│   ├── tools.py              # 10 deterministic booking/order tools + dashboard queries
│   ├── agent.py              # ConciergeAgent (Gemini function calling + offline fallback)
│   └── main.py               # FastAPI server & API routes
├── static/
│   └── index.html            # Chat + Live Operations Dashboard UI
└── tests/
    └── test_concierge.py     # Pytest suite (4 tests)
```

---

## 3. Setup & Run

```bash
cd /home/kartikchauhan/AI_Traning/day-1

# 1. Create virtual environment & install dependencies
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# 2. Configure environment
cp .env.example .env   # set GEMINI_API_KEY

# 3. Start FastAPI server
.venv/bin/python -m uvicorn app.main:app --reload --port 8001
```

Open **http://127.0.0.1:8001** in your browser.

### Run Automated Tests
```bash
.venv/bin/pytest -v
```
All **4 tests** in `tests/test_concierge.py` verify appointment booking/conflict/reschedule/cancel, florist order placement/lookup, offline agent fallback, and FastAPI endpoints.

---

## 4. API Endpoints
- `GET /` — Serves the interactive Chat & Operations Dashboard UI
- `GET /api/health` — Health check
- `POST /api/chat` — Send a natural-language message (`{ session_id, message }`) and receive `{ reply, engine, session_id }`
- `GET /api/dashboard` — Returns live appointments, orders, clinic services, and florist catalog

---

## 5. Contributor & Unresolved Note
- **Contributor**: Kartik Chauhan
- **Note**: Conversation sessions (`ConciergeAgent.sessions`) are stored in-memory; persisting chat sessions to SQLite and adding user authentication are next steps before production deployment.
