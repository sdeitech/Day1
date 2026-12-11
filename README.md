# Day1
AI Training

## Clinic Appointment Agent

A chat assistant that books clinic appointments. It is built with LangChain and LangGraph, with a FastAPI backend, a React frontend and Postgres running in Docker.

**Flow:** the patient describes the issue → the agent asks a follow-up question if needed and picks matching specialties → the patient selects doctors (checkboxes) → picks a slot (radio) → enters name and phone → the appointment is booked.

```
backend/   FastAPI + LangGraph agent + SQLAlchemy (Postgres)
frontend/  React + Vite + TypeScript chat UI
docker-compose.yml  Postgres (+ optional backend/frontend containers)
```

### How it works
- `backend/app/agent/graph.py` is the LangGraph state machine:
  `triage → find_doctors → select_doctors → load_slots → select_slot → collect_details → book`.
  The selection steps pause with `interrupt()`. The UI renders the pending widget and resumes the graph with `Command(resume=...)`.
- `backend/app/agent/triage.py` is the only LLM step. It uses structured output to decide whether the issue is clear enough, and which specialties match.
- Conversation state is saved in Postgres (`PostgresSaver`), so a chat survives a page reload or a server restart.
- Booking locks the slot row (`SELECT ... FOR UPDATE`), and `appointments.slot_id` is unique, so the same slot can't be booked twice.

### Switching the LLM provider
All provider details live in `backend/app/llm.py`, which uses LangChain's `init_chat_model`. To switch, change `.env` and install the provider's package. No code changes are needed:

```bash
pip install langchain-openai          # or langchain-anthropic, langchain-ollama, ...
# backend/.env
LLM_PROVIDER=openai
LLM_MODEL=gpt-4o-mini
OPENAI_API_KEY=...
```

### Run locally (dev)
```bash
# 1. Postgres (host port 5433)
docker compose up -d db

# 2. Backend
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
cp .env.example .env        # set GROQ_API_KEY
.venv/bin/uvicorn app.main:app --reload --port 8000

# 3. Frontend (new terminal)
cd frontend
npm install
npm run dev                 # http://localhost:5173
```

On first start, the backend creates the tables and seeds 16 demo doctors across 8 specialties. It keeps open 30-minute slots for the next 7 days (Mon–Sat).

### Run everything in Docker
```bash
cp backend/.env.example backend/.env   # set GROQ_API_KEY
docker compose up --build              # UI: http://localhost:3000  API: http://localhost:8000/docs
```

### Tests
The tests run the full booking flow against Postgres, with the LLM replaced by a stub, so no API key is needed:
```bash
docker compose up -d db
docker compose exec db psql -U clinic -d clinic -c "CREATE DATABASE clinic_test"   # once
cd backend && .venv/bin/python -m pytest -q
```

### API
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/chat/message` | `{thread_id?, message}`: send a free-text message |
| POST | `/api/chat/resume` | `{thread_id, value}`: submit a selection (`{doctor_ids}`, `{slot_id}`, `{name, phone}`) |
| GET | `/api/chat/{thread_id}` | Restore a conversation |
| GET | `/api/health` | Health check |

Each response is `{thread_id, messages, pending, appointment}`, where `pending` describes the widget to show.
