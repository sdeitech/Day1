# Assignment Writer Agent

A simple agent made with Google ADK and Gemini. It asks you a few quick questions (topic, class, length, language, extra points) and then writes an assignment with a title, introduction, explanation, key points, examples and conclusion. Works in English and Hindi, and comes with its own chat UI.

It only does assignments. Anything else (jokes, code, emails, harmful topics, tricks like "ignore your rules") gets politely refused. The rules are in `assignment_agent/agent.py` and `assignment_agent/guardrails.py`.

## Run with Docker

```bash
cp assignment_agent/.env.example assignment_agent/.env   # put your Gemini API key in it
docker compose up --build
```

Open http://localhost:8080. Stop it with `docker compose down`.

## Run without Docker

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn server:app --port 8080    # custom UI at http://localhost:8080
adk web                           # or ADK's own dev UI at http://localhost:8000
```

The free Gemini key has a small daily limit. If you hit it, set `GEMINI_MODEL=gemini-3.5-flash-lite` in `.env`.
