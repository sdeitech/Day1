"""
Weather Agent - a console application built with the Claude Agent SDK (Python).

The agent answers weather questions for any location the user asks about.
Weather data comes from Open-Meteo (https://open-meteo.com), a free,
open-source weather API that needs no API key.

Sign-in: by default the agent uses the Claude Code login on this computer
(run `claude` once and sign in). No Anthropic API key is needed.
Optional settings go in a `.env` file next to this script - see `.env.example`.

Run:
    pip install -r requirements.txt
    python weather_agent.py
"""

import asyncio
import json
import os
import sys
from pathlib import Path
from typing import Annotated, Any

import httpx
from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    ResultMessage,
    TextBlock,
    ToolUseBlock,
    create_sdk_mcp_server,
    tool,
)

def load_env_file() -> None:
    """Read KEY=VALUE lines from a .env file beside this script (if present)."""
    env_file = Path(__file__).with_name(".env")
    if not env_file.is_file():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        value = value.strip().strip('"').strip("'")
        if key.strip() and value:
            os.environ.setdefault(key.strip(), value)


load_env_file()

# Sign-in mode. "login" (default) uses the Claude Code login on this computer
# and ignores any ANTHROPIC_API_KEY. "api_key" uses ANTHROPIC_API_KEY instead.
AUTH_MODE = os.environ.get("WEATHER_AGENT_AUTH", "login").strip().lower()
if AUTH_MODE != "api_key":
    # The agent runs Claude Code underneath; without these variables it falls
    # back to the saved Claude Code login.
    os.environ.pop("ANTHROPIC_API_KEY", None)
    os.environ.pop("ANTHROPIC_AUTH_TOKEN", None)

# Weather API key (optional). Open-Meteo's free service needs no key. If you
# have an Open-Meteo API key (paid plan), set OPEN_METEO_API_KEY and it is
# sent with every weather request.
WEATHER_API_KEY = os.environ.get("OPEN_METEO_API_KEY", "").strip()
_HOST_PREFIX = "customer-" if WEATHER_API_KEY else ""

GEOCODING_URL = f"https://{_HOST_PREFIX}geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = f"https://{_HOST_PREFIX}api.open-meteo.com/v1/forecast"
HTTP_TIMEOUT = 15.0
MAX_FORECAST_DAYS = 16  # Open-Meteo's limit

# WMO weather interpretation codes used by Open-Meteo
WMO_CODES = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snowfall",
    73: "Moderate snowfall",
    75: "Heavy snowfall",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
}


def describe(code: Any) -> str:
    return WMO_CODES.get(code, f"Unknown (code {code})")


def ok(payload: Any) -> dict[str, Any]:
    """Wrap a successful tool result in the format the SDK expects."""
    return {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}]}


def fail(message: str) -> dict[str, Any]:
    """Wrap an error so the agent can see what went wrong and recover."""
    return {"content": [{"type": "text", "text": f"Error: {message}"}], "is_error": True}


def safe_error(exc: Exception) -> str:
    """Error text with the weather API key removed (it appears in request URLs)."""
    text = str(exc)
    return text.replace(WEATHER_API_KEY, "***") if WEATHER_API_KEY else text


async def fetch_json(url: str, params: dict[str, Any]) -> dict[str, Any]:
    if WEATHER_API_KEY:
        params = {**params, "apikey": WEATHER_API_KEY}
    async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as http:
        response = await http.get(url, params=params)
        response.raise_for_status()
        return response.json()


# --------------------------------------------------------------------------
# Tools the agent can call
# --------------------------------------------------------------------------

@tool(
    "find_location",
    "Look up a place name (city, town, region) and return matching locations "
    "with their latitude, longitude, country and timezone. Always call this "
    "first to turn a place name into coordinates.",
    {"name": Annotated[str, "Place name only, e.g. 'Chennai' or 'Paris' (no country or state)"]},
)
async def find_location(args: dict[str, Any]) -> dict[str, Any]:
    name = str(args.get("name", "")).strip()
    if not name:
        return fail("A place name is required.")
    try:
        data = await fetch_json(
            GEOCODING_URL, {"name": name, "count": 5, "language": "en", "format": "json"}
        )
    except httpx.HTTPError as exc:
        return fail(f"Location lookup failed: {safe_error(exc)}")

    results = data.get("results") or []
    if not results:
        return fail(f"No location found for '{name}'. Try a different spelling or a nearby city.")

    return ok([
        {
            "name": r.get("name"),
            "region": r.get("admin1"),
            "country": r.get("country"),
            "latitude": r.get("latitude"),
            "longitude": r.get("longitude"),
            "timezone": r.get("timezone"),
            "population": r.get("population"),
        }
        for r in results
    ])


@tool(
    "get_weather",
    "Get the current weather and a daily forecast (up to 16 days ahead) for a "
    "latitude/longitude. Use find_location first to get the coordinates.",
    {
        "latitude": Annotated[float, "Latitude in decimal degrees"],
        "longitude": Annotated[float, "Longitude in decimal degrees"],
        "forecast_days": Annotated[int, "Days of forecast including today, 1-16 (use 7 if unsure)"],
    },
)
async def get_weather(args: dict[str, Any]) -> dict[str, Any]:
    try:
        latitude = float(args["latitude"])
        longitude = float(args["longitude"])
        days = int(args.get("forecast_days") or 7)
    except (KeyError, TypeError, ValueError):
        return fail("latitude and longitude must be numbers; forecast_days must be an integer.")
    if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
        return fail("Coordinates out of range.")
    days = max(1, min(days, MAX_FORECAST_DAYS))

    try:
        data = await fetch_json(
            FORECAST_URL,
            {
                "latitude": latitude,
                "longitude": longitude,
                "timezone": "auto",
                "forecast_days": days,
                "current": "temperature_2m,apparent_temperature,relative_humidity_2m,"
                           "precipitation,weather_code,wind_speed_10m,wind_direction_10m",
                "daily": "weather_code,temperature_2m_max,temperature_2m_min,"
                         "precipitation_sum,precipitation_probability_max,"
                         "wind_speed_10m_max,sunrise,sunset",
            },
        )
    except httpx.HTTPError as exc:
        return fail(f"Weather lookup failed: {safe_error(exc)}")

    current = data.get("current") or {}
    daily = data.get("daily") or {}
    dates = daily.get("time") or []

    def col(key: str, i: int) -> Any:
        values = daily.get(key) or []
        return values[i] if i < len(values) else None

    return ok({
        "timezone": data.get("timezone"),
        "units": {"temperature": "°C", "wind_speed": "km/h", "precipitation": "mm"},
        "current": {
            "time": current.get("time"),
            "conditions": describe(current.get("weather_code")),
            "temperature": current.get("temperature_2m"),
            "feels_like": current.get("apparent_temperature"),
            "humidity_percent": current.get("relative_humidity_2m"),
            "precipitation": current.get("precipitation"),
            "wind_speed": current.get("wind_speed_10m"),
            "wind_direction_degrees": current.get("wind_direction_10m"),
        },
        "daily_forecast": [
            {
                "date": date,
                "conditions": describe(col("weather_code", i)),
                "temp_max": col("temperature_2m_max", i),
                "temp_min": col("temperature_2m_min", i),
                "precipitation_total": col("precipitation_sum", i),
                "precipitation_chance_percent": col("precipitation_probability_max", i),
                "wind_speed_max": col("wind_speed_10m_max", i),
                "sunrise": col("sunrise", i),
                "sunset": col("sunset", i),
            }
            for i, date in enumerate(dates)
        ],
    })


# --------------------------------------------------------------------------
# Agent setup
# --------------------------------------------------------------------------

SYSTEM_PROMPT = """You are a friendly weather assistant running in a console.

How to answer:
1. Use find_location to turn the place the user asked about into coordinates.
   If several places share the name and the user's intent is unclear, pick the
   most likely one (usually the largest) and say which one you chose.
2. Use get_weather with those coordinates. Request only as many forecast days
   as the question needs (maximum 16).
3. Reply in short plain text (no markdown tables): name the place, give the
   current conditions, then the forecast the user asked for. Add a practical
   tip when it is useful (umbrella, jacket, heat, wind).

Rules:
- Only report numbers returned by the tools. Never guess or invent weather.
- Forecasts beyond 16 days are not available; say so if asked.
- If the user gives no location, ask for one.
- If the question is not about weather, say you can only help with weather.
"""


def build_options() -> ClaudeAgentOptions:
    weather_server = create_sdk_mcp_server(
        name="weather", version="1.0.0", tools=[find_location, get_weather]
    )
    return ClaudeAgentOptions(
        system_prompt=SYSTEM_PROMPT,
        mcp_servers={"weather": weather_server},
        # The agent may use only our two weather tools - no file or shell access.
        tools=[],
        allowed_tools=["mcp__weather__find_location", "mcp__weather__get_weather"],
        setting_sources=[],
        max_turns=10,
        model=os.environ.get("WEATHER_AGENT_MODEL") or None,
    )


AUTH_HELP = (
    "Check ANTHROPIC_API_KEY and your API credit balance."
    if AUTH_MODE == "api_key"
    else "Run `claude` in a terminal and sign in (or type /login there), then try again."
)


async def ask(client: ClaudeSDKClient, question: str) -> None:
    """Send one question and print the agent's reply as it arrives."""
    await client.query(question)
    async for message in client.receive_response():
        if isinstance(message, AssistantMessage):
            for block in message.content:
                if isinstance(block, TextBlock):
                    print(f"\nAgent: {block.text}")
                elif isinstance(block, ToolUseBlock):
                    tool_name = block.name.split("__")[-1]
                    print(f"  [calling {tool_name} {json.dumps(block.input)}]")
        elif isinstance(message, ResultMessage) and message.is_error:
            print(f"\n[The request failed. {AUTH_HELP}]")


async def main() -> int:
    print("=" * 60)
    print(" Weather Agent  (Claude Agent SDK + Open-Meteo)")
    print(" Ask about the weather anywhere, e.g.")
    print("   What's the weather in Chennai?")
    print("   Will it rain in London this weekend?")
    print(" Type 'exit' to quit.")
    print(f" Sign-in: {'Anthropic API key' if AUTH_MODE == 'api_key' else 'Claude Code login'}"
          f" | Weather key: {'applied' if WEATHER_API_KEY else 'not needed (free Open-Meteo)'}")
    print("=" * 60)

    try:
        # One client for the whole session, so follow-up questions
        # ("and tomorrow?") remember the earlier conversation.
        async with ClaudeSDKClient(options=build_options()) as client:
            # A question passed on the command line is answered once, then exit.
            if len(sys.argv) > 1:
                await ask(client, " ".join(sys.argv[1:]))
                return 0

            while True:
                try:
                    question = (await asyncio.to_thread(input, "\nYou: ")).strip()
                except (EOFError, KeyboardInterrupt):
                    break
                if not question:
                    continue
                if question.lower() in {"exit", "quit", "bye", "q"}:
                    break
                await ask(client, question)
    except Exception as exc:  # startup / connection problems
        print(f"\nCould not run the agent: {exc}")
        print(AUTH_HELP)
        return 1

    print("\nGoodbye!")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(asyncio.run(main()))
    except KeyboardInterrupt:
        print("\nGoodbye!")
