from datetime import datetime, timedelta

import pytest

from assistant.tools.cinema import MOVIES, SCREENS, TIME_SLOTS, Cinema, CinemaError, showtimes_for_date

FRIDAY_9AM = datetime(2026, 12, 11, 9, 0)


class Clock:
    def __init__(self, start: datetime = FRIDAY_9AM):
        self.now = start

    def __call__(self) -> datetime:
        return self.now


def free_seats(cinema: Cinema, showtime_id: str, count: int) -> list[str]:
    return [s["id"] for s in cinema.seat_map(showtime_id) if s["status"] == "available"][:count]


def test_every_movie_plays_twice_a_day_at_different_times_without_double_booking_a_screen():
    day = showtimes_for_date("2026-12-12")
    assert len(day) == len(TIME_SLOTS) * len(SCREENS)
    for movie in MOVIES:
        times = [s.time for s in day if s.movie_id == movie.id]
        assert len(times) == 2 and len(set(times)) == 2
    slots = [(s.time, s.screen) for s in day]
    assert len(set(slots)) == len(slots)


def test_schedule_is_the_same_every_time():
    assert showtimes_for_date("2026-12-12") == showtimes_for_date("2026-12-12")


def test_never_returns_shows_that_have_started():
    cinema = Cinema(now=Clock(datetime(2026, 12, 11, 12, 0)))
    today = cinema.search_showtimes(date="2026-12-11")
    assert today and all(s["time"] > "12:00" for s in today)


def test_filters_by_time_title_and_party_size():
    cinema = Cinema(now=Clock())
    evening = cinema.search_showtimes(date="2026-12-12", from_time="18:00", to_time="21:30")
    assert evening and all("18:00" <= s["time"] <= "21:30" for s in evening)
    assert all(s["title"] == "The Godfather" for s in cinema.search_showtimes(title_query="godfather"))
    assert all(s["longest_adjacent_block"] >= 4 for s in cinema.search_showtimes(party_size=4))


def test_hold_blocks_the_seats_then_booking_confirms_them():
    cinema = Cinema(now=Clock())
    show = cinema.search_showtimes(date="2026-12-12")[0]
    seats = free_seats(cinema, show["showtime_id"], 2)

    hold = cinema.hold_seats(show["showtime_id"], seats)
    assert hold["total"] > 0
    with pytest.raises(CinemaError, match="Not available"):
        cinema.hold_seats(show["showtime_id"], [seats[0]])

    booking = cinema.confirm_hold(hold["hold_id"])
    assert booking["reference"].startswith("BK-") and booking["seats"] == seats
    statuses = {s["id"]: s["status"] for s in cinema.seat_map(show["showtime_id"])}
    assert all(statuses[s] == "booked" for s in seats)
    with pytest.raises(CinemaError):
        cinema.get_hold(hold["hold_id"])


def test_expired_hold_frees_the_seats():
    clock = Clock()
    cinema = Cinema(now=clock, hold_minutes=10)
    show = cinema.search_showtimes(date="2026-12-12")[0]
    seat = free_seats(cinema, show["showtime_id"], 1)
    hold = cinema.hold_seats(show["showtime_id"], seat)

    clock.now += timedelta(minutes=11)
    with pytest.raises(CinemaError, match="expired"):
        cinema.confirm_hold(hold["hold_id"])
    statuses = {s["id"]: s["status"] for s in cinema.seat_map(show["showtime_id"])}
    assert statuses[seat[0]] == "available"


def test_rejects_unknown_seats_and_showtimes():
    cinema = Cinema(now=Clock())
    show = cinema.search_showtimes(date="2026-12-12")[0]
    with pytest.raises(CinemaError, match="No such seat"):
        cinema.hold_seats(show["showtime_id"], ["Z99"])
    with pytest.raises(CinemaError, match="Unknown showtime"):
        cinema.seat_map("nope")


def test_bookings_survive_a_restart(tmp_path):
    state = tmp_path / "state.json"
    first = Cinema(state_file=state, now=Clock())
    show = first.search_showtimes(date="2026-12-12")[0]
    seats = free_seats(first, show["showtime_id"], 2)
    first.confirm_hold(first.hold_seats(show["showtime_id"], seats)["hold_id"])

    second = Cinema(state_file=state, now=Clock())
    statuses = {s["id"]: s["status"] for s in second.seat_map(show["showtime_id"])}
    assert all(statuses[s] == "booked" for s in seats)
