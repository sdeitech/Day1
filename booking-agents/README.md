# Booking Agents: an AI booking agent for any business

Set it up for a clinic, salon, restaurant, tutor, florist, bakery, food delivery or anything else: open `/setup`, pick where you'll use it, describe the business in plain words, and the agent configures itself. It takes bookings or orders on WhatsApp, any website, or any other channel. The clinic and Flourished come ready-made. They run on Google Gemini's free tier by default, and switch to OpenAI or Claude with one setting.

```bash
pip install -r requirements.txt
cp .env.example .env        # paste your GEMINI_API_KEY
export $(grep -v '^#' .env | xargs)
uvicorn booking_agents.server:app --port 8000
# open http://localhost:8000/setup  (add a business)  or  /demo  (chat)
```

- Tests: `pytest -q` (offline) and `python -m booking_agents.guardrail_check` (live)
- Production: `docker compose up -d --build` (PostgreSQL + 4 workers)

**Read [GUIDE.md](GUIDE.md)** for everything else: requirements, the demo UI, testing, guardrails, WhatsApp setup, adding the chat to websites, switching models, scaling and deployment.
