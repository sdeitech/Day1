# Project context: Weather Agent

Console application in Python. A Claude agent (Claude Agent SDK) answers weather
questions for any location the user asks about, using the Open-Meteo API.

## Files

| File | Purpose |
|---|---|
| `weather_agent.py` | The whole app: settings, weather tools, agent setup, console loop |
| `requirements.txt` | `claude-agent-sdk`, `httpx` |
| `.env.example` | Template for optional settings; the real `.env` is git-ignored |
| `README.md` | Setup and usage for people |
| `CLAUDE.md` | Loads this file into Claude Code |

## Commands

```
pip install -r requirements.txt
python weather_agent.py                          # interactive chat
python weather_agent.py "Weather in Indore?"     # one question, then exit
```

There is no test suite yet.

## How it works

1. `load_env_file()` reads `.env` (simple KEY=VALUE parser, no extra dependency).
2. Two tools are defined with `@tool` and registered through
   `create_sdk_mcp_server(name="weather")`:
   - `find_location(name)`: place name to coordinates (Open-Meteo geocoding).
   - `get_weather(latitude, longitude, forecast_days)`: current weather plus a
     daily forecast, 1 to 16 days.
3. `build_options()` creates `ClaudeAgentOptions`: system prompt, `tools=[]`
   (no built-in file or shell tools), and `allowed_tools` limited to
   `mcp__weather__find_location` and `mcp__weather__get_weather`.
4. `main()` keeps one `ClaudeSDKClient` open for the session so follow-up
   questions keep context.

## Sign-in and keys

- **Claude sign-in (default):** `WEATHER_AGENT_AUTH=login`. The app removes
  `ANTHROPIC_API_KEY` from its environment so the SDK uses the Claude Code
  login saved on this computer. There is no key to copy out of that login.
- **API key mode:** `WEATHER_AGENT_AUTH=api_key` with `ANTHROPIC_API_KEY` in
  `.env`. Needs API credits.
- **Weather key:** optional `OPEN_METEO_API_KEY`. Empty means the free
  Open-Meteo endpoints (no key). When set, requests go to the `customer-`
  Open-Meteo hosts with an `apikey` parameter.

## Rules for changes

- Never hard-code keys or print them. Keys live only in `.env`. Route HTTP
  error text through `safe_error()` so the weather key is not shown.
- Tools return `{"content": [{"type": "text", "text": ...}]}`; use the `ok()`
  and `fail()` helpers. Return `fail()` instead of raising.
- A new tool must be added in two places: the `tools=[...]` list in
  `create_sdk_mcp_server` and `allowed_tools` (as `mcp__weather__<name>`).
- Keep the agent limited to weather: do not enable built-in tools.
- The agent must report only values returned by the tools.
- Keep the app a single file unless it grows well beyond its current size.
- Units are metric (°C, km/h, mm); forecasts are capped at 16 days.
- Target Python 3.10+ on Windows (PowerShell) first.
