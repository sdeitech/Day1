"""Movie ratings for the 5-star rule: live from TMDB, or an offline sample when there is no TMDB key."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Protocol

import httpx


class RatingError(Exception):
    """A rating lookup failed in a way the agent should hear about."""


@dataclass(frozen=True)
class FiveStarRule:
    """The bar for "5-star", on TMDB's 0-10 scale. TMDB's best films score about 8.5-8.7."""

    min_score: float = 8.5
    min_votes: int = 500

    def describe(self) -> str:
        return f"TMDB score of at least {self.min_score}/10 from at least {self.min_votes} votes"


def build_rating(
    title: str, year: int | None, score: float, vote_count: int, source: str, rule: FiveStarRule, note: str | None = None
) -> dict:
    rating = {
        "title": title,
        "year": year,
        "source": source,
        "score": round(score, 1),
        "vote_count": vote_count,
        "stars": round(score / 2, 1),
        "qualifies_as_five_star": score >= rule.min_score and vote_count >= rule.min_votes,
        "five_star_rule": rule.describe(),
    }
    if note:
        rating["note"] = note
    return rating


class RatingProvider(Protocol):
    label: str

    def get_rating(self, title: str, year: int | None = None) -> dict | None:
        """Returns a rating dict, or None if the movie can't be found."""
        ...


def _normalize(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", title.lower())


def _release_year(movie: dict) -> int | None:
    released = movie.get("release_date") or ""
    return int(released[:4]) if released[:4].isdigit() else None


class TmdbRatings:
    """Live audience ratings from The Movie Database (https://www.themoviedb.org)."""

    label = "TMDB (live)"
    SEARCH_URL = "https://api.themoviedb.org/3/search/movie"

    def __init__(
        self,
        rule: FiveStarRule,
        read_access_token: str | None = None,
        api_key: str | None = None,
        client: httpx.Client | None = None,
    ):
        if not read_access_token and not api_key:
            raise ValueError("TmdbRatings needs a TMDB read access token or API key.")
        self._rule = rule
        self._token = read_access_token
        self._api_key = api_key
        self._client = client or httpx.Client(timeout=10)
        self._cache: dict[tuple[str, int | None], dict | None] = {}

    def get_rating(self, title: str, year: int | None = None) -> dict | None:
        key = (title, year)
        if key in self._cache:
            return self._cache[key]

        params: dict[str, str] = {"query": title}
        if year is not None:
            params["year"] = str(year)
        headers = {"accept": "application/json"}
        if self._token:
            headers["authorization"] = f"Bearer {self._token}"
        else:
            params["api_key"] = self._api_key or ""

        try:
            response = self._client.get(self.SEARCH_URL, params=params, headers=headers)
        except httpx.HTTPError as error:
            raise RatingError(f"Could not reach TMDB: {error}") from error
        if response.status_code == 401:
            raise RatingError("TMDB rejected the credentials (401). Check TMDB_READ_ACCESS_TOKEN.")
        if response.is_error:
            raise RatingError(f"TMDB request failed: HTTP {response.status_code}")

        results = response.json().get("results") or []
        wanted = _normalize(title)

        # Prefer an exact title (and year) match; among equals, the most-voted film beats obscure namesakes.
        def rank(movie: dict) -> tuple[int, int]:
            exact = 2 if _normalize(movie.get("title", "")) == wanted else 0
            same_year = 1 if year is not None and _release_year(movie) == year else 0
            return exact + same_year, movie.get("vote_count", 0)

        best = max(results, key=rank, default=None)
        rating = (
            build_rating(best["title"], _release_year(best), best["vote_average"], best["vote_count"], "TMDB", self._rule)
            if best
            else None
        )
        self._cache[key] = rating
        return rating


# Approximate TMDB figures for the mock catalog, so the agent works without a TMDB key. Not live.
_SAMPLE = {
    ("The Shawshank Redemption", 1994): (8.7, 28000),
    ("The Godfather", 1972): (8.7, 21000),
    ("Spirited Away", 2001): (8.5, 17000),
    ("Parasite", 2019): (8.5, 19000),
    ("Interstellar", 2014): (8.4, 37000),
    ("Dune: Part Two", 2024): (8.1, 7000),
    ("Oppenheimer", 2023): (8.1, 10000),
    ("Barbie", 2023): (7.0, 10000),
    ("Morbius", 2022): (6.3, 4000),
    ("Cats", 2019): (4.6, 1500),
}


class SampleRatings:
    label = "offline sample (set TMDB_READ_ACCESS_TOKEN for live TMDB ratings)"

    def __init__(self, rule: FiveStarRule):
        self._rule = rule

    def get_rating(self, title: str, year: int | None = None) -> dict | None:
        entry = _SAMPLE.get((title, year))
        if entry is None:
            return None
        score, votes = entry
        return build_rating(
            title, year, score, votes, "offline sample", self._rule,
            note="Approximate offline value, not a live TMDB lookup.",
        )
