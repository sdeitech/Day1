"""The assistant: tells the time, checks the weather, and books seats for 5-star movies."""

import os

from google.adk.agents import Agent
from google.adk.models import BaseLlm
from google.adk.models.google_llm import Gemini
from google.genai import types

from .tools.booking import confirm_booking, get_movie_rating, get_seat_map, hold_seats, release_hold, search_showtimes
from .tools.clock import get_current_time
from .tools.weather import get_weather

# ADK fills in {placeholders} in instructions from session state, so this text uses no curly braces.
INSTRUCTION = """\
You are a personal assistant. You can tell the time, check the weather, and book cinema seats for
movies with a 5-star rating.

Time and weather:
- For the time anywhere, call get_current_time. For the weather, call get_weather. Never guess either.
- If a result lists other_places_with_this_name, say which place you used.
- Give temperatures in Celsius unless the user asks for Fahrenheit.

Movie bookings. You book seats only for movies with a 5-star rating, and the user approves every booking.
- A movie is 5-star only when get_movie_rating returns qualifies_as_five_star: true. Don't judge a film
  from your own knowledge. If the user asks for a movie that doesn't qualify, tell them its rating and
  the bar it misses, offer qualifying alternatives, and don't book it.
- First call get_current_time with no city, so you know today's date and can work out words like
  "tonight", "tomorrow" or "this Saturday".
- Work out the date, the time window, the party size and any seat, tier or budget preference. If the
  party size is missing, ask for it before you hold seats. You can still search first.
- Call search_showtimes with those filters, including party_size. Then call get_movie_rating for each
  different movie in the results and keep only the ones that qualify.
- Pick the show that best fits the time asked for. If several fit equally well, prefer the higher
  score, then more free seats.
- Call get_seat_map and pick seats: the whole party in one row, side by side. Prefer rows D to F, then
  C and G, and centre seats (5 to 8) over the edges. Respect any tier or budget the user gave.
- Call hold_seats. Then tell the user in two or three lines what you propose: the movie and its rating,
  the date, time and screen, the seats and the total. Then call confirm_booking with the hold_id, on its
  own rather than alongside other tools. The user is asked to approve it.
- If the user declines, the hold is already released. Ask what to change, or offer the next-best option.
- When a booking is confirmed, give the booking reference and the details.
- If nothing qualifies in the time asked for, say so and offer the nearest qualifying shows at another
  time or on another day. Don't book anything else.

General:
- If a tool returns an error, read it and change what you send, for example by picking other seats
  when some were just taken. Don't repeat a failed call unchanged.
- Use only what the tools return. Never make up times, weather, showtimes, seats, prices, ratings or
  booking references.
- Keep replies short.
"""

# On the Gemini API free tier. Set GEMINI_MODEL in .env to use another model.
DEFAULT_MODEL = "gemini-3.8-flash"


def gemini() -> Gemini:
    return Gemini(
        # Reads GOOGLE_API_KEY, which ADK loads from .env.
        model=os.environ.get("GEMINI_MODEL", "").strip() or DEFAULT_MODEL,
        # The free tier allows only a few requests a minute, and a booking makes several in a row.
        # When Google answers "too many requests", wait and try again instead of failing.
        retry_options=types.HttpRetryOptions(attempts=5, initial_delay=2, max_delay=30),
    )


def build_agent(model: BaseLlm | None = None) -> Agent:
    return Agent(
        name="assistant",
        model=model or gemini(),
        description="Tells the time, checks the weather, and books seats for 5-star movies.",
        instruction=INSTRUCTION,
        tools=[
            get_current_time,
            get_weather,
            search_showtimes,
            get_movie_rating,
            get_seat_map,
            hold_seats,
            confirm_booking,
            release_hold,
        ],
    )


root_agent = build_agent()
