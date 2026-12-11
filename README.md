# Day1
AI Training

## General-purpose agent (LangGraph + Claude Agent SDK)

You type any request. A router works out what kind of request it is, and the matching
specialist agent handles it with its own tools, then replies.

```
START -> router -> booking  -> END    (appointments: services, availability, book, find, cancel)
                -> florist  -> END    (flower shop: catalog, place / track / update orders)
                -> general  -> END    (anything else)
```

- **Claude**: reached through the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk)
  (`claude-agent-sdk`). It runs Claude Code under the hood, so it uses this computer's
  Claude Code login: no API key or `.env` file.
- **Router**: a one-shot Agent SDK query with structured output that picks a specialist from
  the conversation so far, so follow-ups ("make it 3pm instead") stay with the same specialist.
- **Specialists**: an Agent SDK query that can use only its domain's tools. Claude Code's
  built-in tools (shell, files, web) are switched off, and local Claude Code settings are ignored.
- **Tools**: plain Python functions in `agent/tools/`. `agent/sdk_tools.py` turns them into
  Agent SDK tools, building each schema from the type hints and docstring.
- **Memory**: each conversation keeps one Agent SDK session per specialist and resumes it;
  a specialist joining mid-conversation is given the recent transcript.
- **Data**: bookings and orders are saved as JSON in `data/`.

### Run it

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
claude auth login            # once per computer, if Claude Code isn't signed in yet
.venv/bin/uvicorn server:app --port 8000     # web chat at http://localhost:8000
.venv/bin/python main.py                     # or chat in the terminal
```

If you don't have the `claude` command, the Agent SDK ships one:
`.venv/lib/python3.*/site-packages/claude_agent_sdk/_bundled/claude auth login`.

The web page shows which specialist answered and every tool the agent called.

Example:

```
You: I want a haircut appointment tomorrow at 11am
[booking] Agent: Sure. What name and phone number should I book it under?
You: Arvind, 9876543210
[booking] Agent: Booked APT-0001: haircut for Arvind on 2026-12-12 at 11:00.
You: Also send 2 red rose bouquets to 12 MG Road on Friday
[florist] Agent: Order ORD-0001 placed: 2 x red roses bouquet, total Rs 2400 ...
```

### Add a new business

1. Write its tools in `agent/tools/<name>.py` as plain functions with type hints and a docstring.
2. Add a `Domain(...)` entry in `agent/domains.py` with a one-line description.

The router picks it up from the description. You don't need to change the graph.

### Tests

```bash
.venv/bin/python -m pytest -q
```

The tests run the real graph and tool adapter with a scripted stand-in for the Agent SDK's
`query`, so they need no Claude login, and they check that built-in tools stay switched off.

### Model

Uses Claude Code's default model. Set `AGENT_MODEL` (for example `opus` or `sonnet`) to choose one.
