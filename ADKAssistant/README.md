# ADK Assistant

A personal assistant built with Google's [Agent Development Kit](https://adk.dev/) (ADK) in Python. It runs on Gemini through a free-tier Gemini API key. It can:

- **Tell the time** anywhere: "What time is it in Tokyo?"
- **Check the weather**, now and up to 7 days ahead: "Will it rain in Delhi this weekend?"
- **Book cinema seats, but only for 5-star movies**: "Book 2 seats for something good tonight around 8."

The cinema is a mock one, built in. It has 10 films across 4 screens, a schedule for the next 7 days, a seat map and prices. Bookings are saved to `data/cinema-state.json`. Nothing is paid for and no real tickets are issued.

## Setup

You need Python 3.10 or later.

```bash
cd ~/Desktop/ADKAssistant
python3 -m venv .venv
source .venv/bin/activate
pip install "google-adk>=2.16" httpx pytest
```

Install the plain `google-adk` package, which already includes the Gemini client. Its `[extensions]` extra pulls in dozens of other AI frameworks that this agent doesn't use, and takes more than 10 minutes to install.

### Gemini API key (free)

1. Create a key in Google AI Studio on the [API Keys page](https://aistudio.google.com/app/apikey).
2. Copy the example settings file and put the key in it:

   ```bash
   cp .env.example .env
   ```

   Then open `.env` and fill in `GOOGLE_API_KEY=`. Git ignores `.env`, so the key stays out of version control. Don't paste the key into chats or commit messages.

ADK loads `.env` automatically when you start the agent.

### Other settings (optional)

Every other setting in `.env` has a working default. The useful one is `TMDB_READ_ACCESS_TOKEN`, a free token from [themoviedb.org](https://www.themoviedb.org/settings/api) that gives the agent live ratings. Without it, the agent uses a built-in list of sample ratings for the 10 mock films.

## Run it

```bash
adk web agents            # chat in the browser at http://localhost:8000
adk run agents/assistant  # or chat in the terminal
```

`adk web` is a development server with no login. Run it on your own machine only.

## How a booking works

1. The agent asks for anything it needs: which day, roughly what time, and how many people.
2. It searches the cinema's schedule, then looks up each film's rating. A film counts as **5-star** if it scores at least **8.5/10 on TMDB from at least 500 votes**. You can change both numbers in `.env`.
3. It picks the best-fitting show and seats: the whole party side by side, near the middle of the room.
4. It **holds** those seats for 10 minutes and tells you what it proposes.
5. **You approve or decline.** In `adk web` a confirmation box appears. In `adk run`, type `yes` to book; anything else declines. Only after a "yes" is the booking made and a reference such as `BK-1A2B3C4D` given. A "no" releases the seats.

The tools themselves enforce the rules, not just the prompt. `hold_seats` refuses a film that isn't 5-star, and `confirm_booking` books nothing until you approve.

## About the free tier

- **Cost:** nothing. `gemini-3.8-flash`, the default model, is free of charge on the free tier.
- **Your messages may be used by Google.** On the free tier, Google says content is used to improve its products. Don't type anything private into the assistant. A paid key changes this.
- **Rate limits:** the free tier allows a limited number of requests per minute and per day, per Google Cloud project. Your exact limits are shown in Google AI Studio. A booking makes about 6–8 requests in a row. If Google answers "too many requests", the agent waits and tries again, up to 5 attempts in all, before giving up. The daily allowance resets at midnight Pacific time.
- **Another model:** set `GEMINI_MODEL` in `.env`, for example to `gemini-3.6-flash`, which is also on the free tier.

## Project layout

```
agents/assistant/
  agent.py          the agent: model, instruction and tools
  tools/clock.py    get_current_time
  tools/weather.py  get_weather (Open-Meteo: free, no key)
  tools/places.py   finds a city's coordinates and time zone (Open-Meteo geocoding)
  tools/booking.py  the six booking tools the agent calls
  tools/cinema.py   the mock cinema: schedule, seats, holds, bookings
  tools/ratings.py  TMDB ratings, sample ratings and the 5-star rule
tests/              18 tests; none of them call Gemini or the internet
```

## Tests

```bash
pytest
```

The agent-flow tests run the real ADK agent against a scripted stand-in for Gemini. They check:
- that the booking waits for your approval without making an extra model request;
- that declining releases the seats;
- which tools the model is offered;
- that the default model is the free-tier one, with retries turned on.
