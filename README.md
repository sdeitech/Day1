# Clinic + Flower Shop Multi-Agent (LangChain + LangGraph + Gemini)

A chat assistant with two agents: one books clinic appointments, the other takes
flower orders. A router sends each message to the right agent.

## Setup
    pip install -r requirements.txt
    cp .env.example .env                 # then put your GOOGLE_API_KEY in .env
    python main.py                       # terminal chat
    streamlit run app.py                 # web UI at http://localhost:8501

Get an API key from [Google AI Studio](https://aistudio.google.com/apikey).
Run the web UI with `streamlit run app.py`, not `python app.py`.

## Configuration
| Setting | Where | Default |
|---|---|---|
| `GOOGLE_API_KEY` | `.env` | required |
| `GEMINI_THINKING_LEVEL` | `.env` (optional) | `low` (`minimal` / `low` / `medium` / `high`) |
| `MODEL` | `config.py` | `gemini-3.5-flash` |

A lower thinking level makes replies faster. Raise it if answers get worse.

## Structure
    chat.py          shared logic: menu shortcut, routing, agent calls, tool-call log
    main.py          terminal chat loop (prints each tool call)
    app.py           Streamlit web UI: chat, quick actions, live data tabs, tools used
    router.py        keyword shortcut + Gemini classifier -> clinic / flower / other
    guardrails.py    input checks, emergency detection, rate limit, field validators
    config.py        model + shared helpers
    agents/clinic.py clinic tools + agent
    agents/flower.py flower tools + agent

## How a message is handled
1. `guardrails` clean the text, rate-limit, and block emergencies and prompt injection.
2. Before a domain is chosen, typing `1` or `2` picks one. Otherwise the router
   asks Gemini to classify the message.
3. Once a domain is chosen, the router skips the LLM call and stays in that domain.
   It only re-classifies if the message mentions the other domain (e.g. "flowers"
   during a booking).
4. The domain's agent answers, calling tools as needed.

## Web UI
- Chat on the left with shortcut buttons (book, check slots, browse flowers, track, cancel).
- Live data on the right: clinic slots, bookings, flower stock and orders.
- Each reply that used tools has a **Tools used** section showing the tool name,
  arguments and result. The terminal chat prints the same as `[tool] agent.name(args)`.

## Notes
- Data is in-memory (resets on restart). Swap dicts for SQLite/Postgres.
- Each domain keeps its own chat history (thread_id = session-domain).
- Change MODEL in config.py if Google renames the Gemini model.

## Guardrails (guardrails.py)
- Input: max 500 chars, control-char cleanup, prompt-injection patterns blocked,
  20 messages/min per session.
- Emergencies (chest pain, suicidal language, etc.) get an immediate 112 / crisis-line
  reply without calling the LLM.
- Tools validate name, Indian mobile number, future date (<=90 days), address,
  quantity (1-20), card message length and ID format before touching data.
- Agents are capped at 12 graph steps; LLM/API errors return a friendly message.
- Prompts tell agents to stay in scope and treat user text as data.
