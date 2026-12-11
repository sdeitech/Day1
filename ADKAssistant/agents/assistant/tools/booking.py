"""Movie booking tools: search shows, check ratings, hold seats, and book only after the user approves."""

from __future__ import annotations

import os
import re
from pathlib import Path

from google.adk.tools.tool_context import ToolContext

from .cinema import Cinema, CinemaError
from .ratings import FiveStarRule, RatingError, RatingProvider, SampleRatings, TmdbRatings

PROJECT_ROOT = Path(__file__).resolve().parents[3]
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")

_cinema: Cinema | None = None
_ratings: RatingProvider | None = None
_rating_cache: dict[str, dict] = {}


def _env_number(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    return float(raw) if raw else default


def configure(cinema: Cinema | None = None, ratings: RatingProvider | None = None) -> None:
    """Swap in a different cinema or rating source (used by tests)."""
    global _cinema, _ratings
    _cinema, _ratings = cinema, ratings
    _rating_cache.clear()


def get_cinema() -> Cinema:
    global _cinema
    if _cinema is None:
        state_file = os.environ.get("CINEMA_STATE_FILE") or PROJECT_ROOT / "data" / "cinema-state.json"
        _cinema = Cinema(state_file=Path(state_file), hold_minutes=_env_number("HOLD_MINUTES", 10))
    return _cinema


def get_ratings() -> RatingProvider:
    global _ratings
    if _ratings is None:
        rule = FiveStarRule(
            min_score=_env_number("FIVE_STAR_MIN_SCORE", 8.5),
            min_votes=int(_env_number("FIVE_STAR_MIN_VOTES", 500)),
        )
        token = os.environ.get("TMDB_READ_ACCESS_TOKEN", "").strip()
        api_key = os.environ.get("TMDB_API_KEY", "").strip()
        _ratings = TmdbRatings(rule, token or None, api_key or None) if token or api_key else SampleRatings(rule)
    return _ratings


def _error(message: str) -> dict:
    return {"status": "error", "error_message": message}


def _rating_for(movie_id: str) -> dict:
    if movie_id not in _rating_cache:
        movie = get_cinema().get_movie(movie_id)
        rating = get_ratings().get_rating(movie.title, movie.year)
        if rating is None:
            raise RatingError(f'No rating found for "{movie.title}" ({movie.year}).')
        _rating_cache[movie_id] = rating
    return _rating_cache[movie_id]


def search_showtimes(
    date: str = "", from_time: str = "", to_time: str = "", title_query: str = "", party_size: int = 0
) -> dict:
    """Searches the cinema's upcoming showtimes. Only the next 7 days exist, and shows that have started are never returned.

    Args:
        date: Local date as YYYY-MM-DD. Leave empty to search all 7 days.
        from_time: Earliest local start time as HH:MM (24-hour). Leave empty for no limit.
        to_time: Latest local start time as HH:MM (24-hour). Leave empty for no limit.
        title_query: Part of a movie title, in any case. Leave empty for all movies.
        party_size: Hide shows that can't seat this many people side by side. 0 means no filter.

    Returns:
        A dict with status and showtimes. Each showtime has showtime_id, movie_id, title, year, date,
        weekday, time, screen, format, available_seats, longest_adjacent_block (most free seats side
        by side in one row) and price_range.
    """
    if date and not _DATE.match(date):
        return _error("date must be YYYY-MM-DD.")
    if any(t and not _TIME.match(t) for t in (from_time, to_time)):
        return _error("from_time and to_time must be HH:MM, 24-hour.")
    if not 0 <= party_size <= 10:
        return _error("party_size must be between 0 and 10.")
    showtimes = get_cinema().search_showtimes(date or None, from_time or None, to_time or None, title_query or None, party_size or None)
    return {"status": "success", "count": len(showtimes), "showtimes": showtimes}


def get_movie_rating(movie_id: str) -> dict:
    """Looks up a movie's public audience rating (TMDB, 0-10) and whether it meets the 5-star bar.

    Call it once for each different movie in the search results. Only qualifies_as_five_star: true counts as 5-star.

    Args:
        movie_id: The movie_id from search_showtimes.

    Returns:
        A dict with status, title, year, source, score, vote_count, stars (0-5), qualifies_as_five_star
        and five_star_rule.
    """
    try:
        return {"status": "success", **_rating_for(movie_id)}
    except (CinemaError, RatingError) as error:
        return _error(str(error))


def get_seat_map(showtime_id: str) -> dict:
    """Gets the seat map for one showtime.

    Row A is nearest the screen and row H is the back. Seats 1-12 run left to right, so 5-8 are the centre.
    A seat's id is its row and number, such as D7.

    Args:
        showtime_id: The showtime_id from search_showtimes.

    Returns:
        A dict with status, screen, format, tier prices, which rows each tier covers, and rows: one
        string per row listing each seat as number:status, where status is free, held or booked.
    """
    try:
        cinema = get_cinema()
        showtime = cinema.get_showtime(showtime_id)
        seats = cinema.seat_map(showtime_id)
    except CinemaError as error:
        return _error(str(error))
    rows: dict[str, list[str]] = {}
    for seat in seats:
        status = "free" if seat["status"] == "available" else seat["status"]
        rows.setdefault(seat["row"], []).append(f"{seat['number']}:{status}")
    return {
        "status": "success",
        "showtime_id": showtime.id,
        "screen": showtime.screen,
        "format": showtime.format,
        "tier_prices": {s["tier"]: f"${s['price']}" for s in seats},
        "tier_rows": {"front": "A-B", "standard": "C-F", "premium": "G-H"},
        "rows": {row: " ".join(entries) for row, entries in rows.items()},
    }


def hold_seats(showtime_id: str, seat_ids: list[str]) -> dict:
    """Holds seats for a showtime for a few minutes. Nothing is booked or charged.

    Refused if the movie doesn't meet the 5-star bar or any seat is not free.

    Args:
        showtime_id: The showtime_id from search_showtimes.
        seat_ids: The seats to hold, such as ["E6", "E7"]. At most 10.

    Returns:
        A dict with status, hold_id, showtime_id, seats, total (in dollars) and expires_at.
    """
    if not 1 <= len(seat_ids) <= 10:
        return _error("Hold between 1 and 10 seats.")
    try:
        cinema = get_cinema()
        showtime = cinema.get_showtime(showtime_id)
        rating = _rating_for(showtime.movie_id)
        if not rating["qualifies_as_five_star"]:
            return _error(
                f"{rating['title']} does not meet the 5-star bar ({rating['score']}/10 from "
                f"{rating['vote_count']} votes; needs a {rating['five_star_rule']}). Seats were not held."
            )
        return {"status": "success", **cinema.hold_seats(showtime_id, seat_ids)}
    except (CinemaError, RatingError) as error:
        return _error(str(error))


def confirm_booking(hold_id: str, tool_context: ToolContext) -> dict:
    """Asks the user to approve a hold and, if they approve, books it.

    Only the user can approve. Call it after hold_seats, once you have told the user what you are proposing.

    Args:
        hold_id: The hold_id from hold_seats.

    Returns:
        A dict with status and the booking (with its reference) if the user approved, or declined: true
        if they said no, in which case the hold has been released.
    """
    cinema = get_cinema()
    try:
        hold = cinema.get_hold(hold_id)
        showtime = cinema.get_showtime(hold["showtime_id"])
        movie = cinema.get_movie(showtime.movie_id)
        rating = _rating_for(movie.id)
    except (CinemaError, RatingError) as error:
        return _error(str(error))

    confirmation = tool_context.tool_confirmation
    if confirmation is None:
        # Pause here until the user answers. Without this, ADK would call the model once more just
        # to say "waiting for approval", which costs a request from the free-tier allowance.
        tool_context.actions.skip_summarization = True
        tool_context.request_confirmation(
            hint=(
                f"Book {movie.title} ({movie.year}, {rating['score']}/10 on {rating['source']}) on "
                f"{showtime.starts_at:%A} {showtime.date} at {showtime.time}, {showtime.screen} "
                f"({showtime.format}). Seats {', '.join(hold['seats'])}, total ${hold['total']}."
            ),
        )
        return {"status": "pending", "message": "Waiting for the user to approve or decline the booking."}

    if not confirmation.confirmed:
        cinema.release_hold(hold["hold_id"])
        return {"status": "success", "declined": True, "message": "The user declined. The hold was released."}

    try:
        return {"status": "success", "booked": True, "booking": cinema.confirm_hold(hold["hold_id"])}
    except CinemaError as error:
        return _error(str(error))


def release_hold(hold_id: str) -> dict:
    """Releases a hold you no longer need, for example after choosing a different show.

    Args:
        hold_id: The hold_id from hold_seats.

    Returns:
        A dict with status and released (false if the hold had already expired or been released).
    """
    return {"status": "success", "released": get_cinema().release_hold(hold_id)}
