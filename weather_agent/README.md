# Weather Agent (Claude Agent SDK, Python)

A console app where a Claude agent answers weather questions for any location.
Weather data comes from [Open-Meteo](https://open-meteo.com), a free, open-source
weather API. It needs no API key.

## Setup

Requires Python 3.10+.

```
pip install -r requirements.txt
```

## Sign-in

By default the app uses the Claude Code login on your computer, so no Anthropic
API key is needed. If you have not signed in yet, run `claude` in a terminal
once and sign in.

Optional settings go in a `.env` file: copy `.env.example` to `.env`.

| Setting | Meaning |
|---|---|
| `WEATHER_AGENT_AUTH` | `login` (default) or `api_key` |
| `ANTHROPIC_API_KEY` | Only for `api_key` mode; needs API credits |
| `OPEN_METEO_API_KEY` | Optional weather key; leave empty for the free service |
| `WEATHER_AGENT_MODEL` | Optional Claude model name |

## Run

```
python weather_agent.py                               # interactive chat
python weather_agent.py "Will it rain in Pune tomorrow?"   # one question
```

Example:

```
You: What's the weather in Chennai this weekend?
  [calling find_location {"name": "Chennai"}]
  [calling get_weather {"latitude": 13.09, "longitude": 80.28, "forecast_days": 3}]

Agent: In Chennai, Tamil Nadu it is currently 28°C and partly cloudy...
```

Follow-up questions ("and next week?") work because the session keeps context.
Type `exit` to quit.

## How it works

| Piece | What it does |
|---|---|
| `find_location` tool | Place name -> latitude/longitude (Open-Meteo geocoding API) |
| `get_weather` tool | Current weather + daily forecast up to 16 days (Open-Meteo forecast API) |
| `create_sdk_mcp_server` | Registers both tools as an in-process MCP server |
| `ClaudeAgentOptions` | System prompt, and limits the agent to only these two tools |
| `ClaudeSDKClient` | Runs the multi-turn conversation loop |

Docs: https://docs.claude.com/en/api/agent-sdk/overview
