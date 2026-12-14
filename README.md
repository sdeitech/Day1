# Day 1 — ConciergeAI (Multi-Business Conversational Assistant)

A multi-turn conversational AI assistant built with **FastAPI**, **SQLite**, and **Google Gemini (`google-genai`) function calling** (with automatic offline rule-based fallback) serving two businesses:

1. **Evergreen Wellness Clinic** (`APT-XXXXXX`): List services, check real-time slot availability, book, look up, reschedule, and cancel appointments.
2. **Bloom & Co. Florist** (`ORD-XXXXXX`): Search catalog, place delivery orders, look up, and cancel orders.

## Quick Start
```bash
cd /home/kartikchauhan/AI_Traning/day-1
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env   # add GEMINI_API_KEY
.venv/bin/python -m uvicorn app.main:app --reload --port 8001
```
Open http://localhost:8001

## Run Tests
```bash
.venv/bin/pytest -v
```

