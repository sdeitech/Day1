# Dev Assistant

A helper for our developer community, made with Google ADK and Gemini. Ask it development or DevOps questions (why Node.js, how to set up Docker / CI / Nginx, what an error means), or ask about any open-source package: is it safe to use, when was it last updated, does it have known vulnerabilities, and is there a better alternative.

Package answers use live data, not the model's memory: deps.dev (npm, PyPI, Go, Maven, Cargo, NuGet, RubyGems), OSV.dev for vulnerabilities, GitHub for repo activity and endoflife.date for versions and support dates. It only answers software questions; anything else, or harmful requests like malware, gets refused.

## Things you can ask

- Should I still use moment.js in a new project?
- axios vs got vs ky for a Node.js backend
- Is the Python requests library still maintained?
- What is the current Node.js LTS? Is Node 20 still supported?
- nodejs kyu use kare backend ke liye?
- How do I write a multi-stage Dockerfile for a Node.js app?

## Files

- `dev_assistant/agent.py` - the agent: its instructions, tools and guardrail hook
- `dev_assistant/tools.py` - live lookups (deps.dev, OSV.dev, GitHub, npm/PyPI downloads, endoflife.date)
- `dev_assistant/guardrails.py` - blocks "ignore your rules" type messages before they reach Gemini
- `server.py` and `web/index.html` - the chat UI
- `Dockerfile`, `docker-compose.yml` - run it in Docker

## Run with Docker

```bash
cp dev_assistant/.env.example dev_assistant/.env   # put your Gemini API key in it
docker compose up --build
```

Open http://localhost:8080. Stop it with `docker compose down`.

## Run without Docker

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn server:app --port 8080    # chat UI at http://localhost:8080
adk web                           # or ADK's dev UI at http://localhost:8000
```

Optional settings in `.env`: `GEMINI_MODEL`, `GITHUB_TOKEN` (higher GitHub limit), `ENABLE_WEB_SEARCH=true` (only if your key allows Google Search). The free Gemini key has a small daily limit; if you hit it, switch `GEMINI_MODEL` or wait a day.
