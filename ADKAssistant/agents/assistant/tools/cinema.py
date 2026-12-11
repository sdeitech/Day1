"""A simulated cinema: generated showtimes and seat maps, with holds and bookings saved to a JSON file.

To use a real ticketing provider, write a class with the same public methods and use it in booking.py.
"""

from __future__ import annotations

import json
import random
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path


class CinemaError(Exception):
    """A problem the agent should see and can act on: a bad id, a taken seat, an expired hold."""


@dataclass(frozen=True)
class Movie:
    id: str
    title: str
    year: int
    runtime_minutes: int


@dataclass(frozen=True)
class Showtime:
    id: str
    movie_id: str
    screen: str
    format: str
    date: str  # local, YYYY-MM-DD
    time: str  # local, HH:MM
    starts_at: datetime


# Real films, so live TMDB lookups return real ratings. Showtimes and seats are simulated.
MOVIES = (
    Movie("shawshank", "The Shawshank Redemption", 1994, 142),
    Movie("godfather", "The Godfather", 1972, 175),
    Movie("spirited-away", "Spirited Away", 2001, 125),
    Movie("parasite", "Parasite", 2019, 133),
    Movie("interstellar", "Interstellar", 2014, 169),
    Movie("dune-part-two", "Dune: Part Two", 2024, 167),
    Movie("oppenheimer", "Oppenheimer", 2023, 181),
    Movie("barbie", "Barbie", 2023, 114),
    Movie("morbius", "Morbius", 2022, 104),
    Movie("cats", "Cats", 2019, 110),
)
SCREENS = (("Screen 1", "IMAX"), ("Screen 2", "Standard"), ("Screen 3", "Standard"), ("Screen 4", "Standard"))
TIME_SLOTS = ("11:00", "13:30", "16:00", "18:30", "21:00")
ROWS = "ABCDEFGH"
SEATS_PER_ROW = 12
TIER_PRICE = {"front": 9, "standard": 13, "premium": 17}
IMAX_SURCHARGE = 5


def tier_for_row(row: str) -> str:
    if row in "AB":
        return "front"
    if row in "GH":
        return "premium"
    return "standard"


def seat_price(tier: str, screen_format: str) -> int:
    return TIER_PRICE[tier] + (IMAX_SURCHARGE if screen_format == "IMAX" else 0)


def showtimes_for_date(day: str) -> list[Showtime]:
    """Every show on one date: each time slot runs a movie on each screen, and each movie plays twice."""
    d = date.fromisoformat(day)
    order = list(MOVIES)
    random.Random(f"schedule|{day}").shuffle(order)
    showtimes = []
    for slot_index, slot in enumerate(TIME_SLOTS):
        hour, minute = (int(part) for part in slot.split(":"))
        for screen_index, (screen, screen_format) in enumerate(SCREENS):
            movie = order[(slot_index * len(SCREENS) + screen_index) % len(order)]
            showtimes.append(
                Showtime(
                    id=f"{day.replace('-', '')}-{slot.replace(':', '')}-s{screen_index + 1}",
                    movie_id=movie.id,
                    screen=screen,
                    format=screen_format,
                    date=day,
                    time=slot,
                    starts_at=datetime(d.year, d.month, d.day, hour, minute),
                )
            )
    return showtimes


def _pre_sold_seats(showtime: Showtime) -> set[str]:
    """Seats sold before the agent arrives. Busier in the evening and at weekends."""
    rng = random.Random(f"sold|{showtime.id}")
    occupancy = 0.2 + rng.random() * 0.25
    occupancy += 0.15 if showtime.starts_at.hour >= 18 else 0
    occupancy += 0.1 if showtime.starts_at.weekday() >= 5 else 0
    return {f"{row}{n}" for row in ROWS for n in range(1, SEATS_PER_ROW + 1) if rng.random() < occupancy}


def _longest_adjacent_block(seats: list[dict]) -> int:
    best = 0
    for row in ROWS:
        run = 0
        for seat in (s for s in seats if s["row"] == row):
            run = run + 1 if seat["status"] == "available" else 0
            best = max(best, run)
    return best


def _short_id() -> str:
    return uuid.uuid4().hex[:8].upper()


class Cinema:
    def __init__(
        self,
        state_file: Path | None = None,
        hold_minutes: float = 10,
        days: int = 7,
        now: Callable[[], datetime] = datetime.now,
    ):
        self._state_file = state_file
        self._hold = timedelta(minutes=hold_minutes)
        self._days = days
        self._now = now
        self._state = self._load()

    # --- queries ---------------------------------------------------------------------------

    def search_showtimes(
        self,
        date: str | None = None,
        from_time: str | None = None,
        to_time: str | None = None,
        title_query: str | None = None,
        party_size: int | None = None,
    ) -> list[dict]:
        now = self._now()
        query = (title_query or "").strip().lower()
        results = []
        for day in self._upcoming_dates():
            if date and date != day:
                continue
            for showtime in showtimes_for_date(day):
                if showtime.starts_at <= now:
                    continue
                if (from_time and showtime.time < from_time) or (to_time and showtime.time > to_time):
                    continue
                movie = self.get_movie(showtime.movie_id)
                if query and query not in movie.title.lower():
                    continue
                summary = self._summarize(showtime, movie)
                if party_size and summary["longest_adjacent_block"] < party_size:
                    continue
                results.append(summary)
        return results

    def get_showtime(self, showtime_id: str) -> Showtime:
        showtime_id = showtime_id.strip()
        try:
            day = f"{showtime_id[0:4]}-{showtime_id[4:6]}-{showtime_id[6:8]}"
            match = next((s for s in showtimes_for_date(day) if s.id == showtime_id), None)
        except ValueError:
            match = None
        if match is None:
            raise CinemaError(f'Unknown showtime id "{showtime_id}". Use a showtime_id from search_showtimes.')
        return match

    def get_movie(self, movie_id: str) -> Movie:
        movie = next((m for m in MOVIES if m.id == movie_id.strip()), None)
        if movie is None:
            raise CinemaError(f'Unknown movie id "{movie_id}". Use a movie_id from search_showtimes.')
        return movie

    def seat_map(self, showtime_id: str) -> list[dict]:
        showtime = self.get_showtime(showtime_id)
        self._drop_expired_holds()
        sold = _pre_sold_seats(showtime)
        booked = {s for b in self._state["bookings"] if b["showtime_id"] == showtime.id for s in b["seats"]}
        held = {s for h in self._state["holds"] if h["showtime_id"] == showtime.id for s in h["seats"]}
        seats = []
        for row in ROWS:
            tier = tier_for_row(row)
            for n in range(1, SEATS_PER_ROW + 1):
                seat_id = f"{row}{n}"
                status = "booked" if seat_id in sold or seat_id in booked else "held" if seat_id in held else "available"
                seats.append(
                    {"id": seat_id, "row": row, "number": n, "tier": tier,
                     "price": seat_price(tier, showtime.format), "status": status}
                )
        return seats

    # --- holds and bookings ---------------------------------------------------------------

    def hold_seats(self, showtime_id: str, seat_ids: list[str]) -> dict:
        showtime = self.get_showtime(showtime_id)
        self._assert_not_started(showtime)
        wanted = list(dict.fromkeys(s.strip().upper() for s in seat_ids))
        seats = {s["id"]: s for s in self.seat_map(showtime.id)}

        unknown = [s for s in wanted if s not in seats]
        if unknown:
            raise CinemaError(f"No such seat: {', '.join(unknown)}. Seats are rows A-H, numbers 1-{SEATS_PER_ROW}.")
        unavailable = [s for s in wanted if seats[s]["status"] != "available"]
        if unavailable:
            raise CinemaError(f"Not available: {', '.join(unavailable)}. Check get_seat_map and pick other seats.")

        now = self._now()
        hold = {
            "hold_id": f"H-{_short_id()}",
            "showtime_id": showtime.id,
            "seats": wanted,
            "total": sum(seats[s]["price"] for s in wanted),
            "created_at": now.isoformat(timespec="seconds"),
            "expires_at": (now + self._hold).isoformat(timespec="seconds"),
        }
        self._state["holds"].append(hold)
        self._save()
        return dict(hold)

    def get_hold(self, hold_id: str) -> dict:
        self._drop_expired_holds()
        hold = next((h for h in self._state["holds"] if h["hold_id"] == hold_id.strip()), None)
        if hold is None:
            raise CinemaError(f"Hold {hold_id} not found: it expired or was released. Hold the seats again.")
        return dict(hold)

    def confirm_hold(self, hold_id: str) -> dict:
        hold = self.get_hold(hold_id)
        showtime = self.get_showtime(hold["showtime_id"])
        self._assert_not_started(showtime)
        booking = {
            "reference": f"BK-{_short_id()}",
            "showtime_id": showtime.id,
            "movie_title": self.get_movie(showtime.movie_id).title,
            "date": showtime.date,
            "time": showtime.time,
            "screen": showtime.screen,
            "seats": hold["seats"],
            "total": hold["total"],
            "booked_at": self._now().isoformat(timespec="seconds"),
        }
        self._state["holds"] = [h for h in self._state["holds"] if h["hold_id"] != hold["hold_id"]]
        self._state["bookings"].append(booking)
        self._save()
        return dict(booking)

    def release_hold(self, hold_id: str) -> bool:
        before = len(self._state["holds"])
        self._state["holds"] = [h for h in self._state["holds"] if h["hold_id"] != hold_id.strip()]
        if len(self._state["holds"]) == before:
            return False
        self._save()
        return True

    # --- internals ------------------------------------------------------------------------

    def _summarize(self, showtime: Showtime, movie: Movie) -> dict:
        seats = self.seat_map(showtime.id)
        prices = [s["price"] for s in seats]
        return {
            "showtime_id": showtime.id,
            "movie_id": movie.id,
            "title": movie.title,
            "year": movie.year,
            "date": showtime.date,
            "weekday": showtime.starts_at.strftime("%A"),
            "time": showtime.time,
            "screen": showtime.screen,
            "format": showtime.format,
            "runtime_minutes": movie.runtime_minutes,
            "available_seats": sum(s["status"] == "available" for s in seats),
            "longest_adjacent_block": _longest_adjacent_block(seats),
            "price_range": f"${min(prices)}-${max(prices)}",
        }

    def _upcoming_dates(self) -> list[str]:
        today = self._now().date()
        return [(today + timedelta(days=i)).isoformat() for i in range(self._days)]

    def _assert_not_started(self, showtime: Showtime) -> None:
        if showtime.starts_at <= self._now():
            raise CinemaError(f"The {showtime.time} show on {showtime.date} has already started.")

    def _drop_expired_holds(self) -> None:
        now = self._now()
        live = [h for h in self._state["holds"] if datetime.fromisoformat(h["expires_at"]) > now]
        if len(live) != len(self._state["holds"]):
            self._state["holds"] = live
            self._save()

    def _load(self) -> dict:
        if self._state_file and self._state_file.exists():
            data = json.loads(self._state_file.read_text())
            return {"holds": data.get("holds", []), "bookings": data.get("bookings", [])}
        return {"holds": [], "bookings": []}

    def _save(self) -> None:
        if self._state_file is None:
            return
        self._state_file.parent.mkdir(parents=True, exist_ok=True)
        self._state_file.write_text(json.dumps(self._state, indent=2) + "\n")
