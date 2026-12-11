"""Finding a city's coordinates and time zone with Open-Meteo's free geocoding API (no key needed)."""

from __future__ import annotations

from dataclasses import dataclass

import httpx

GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
_client = httpx.Client(timeout=10)


def get_json(url: str, params: dict) -> dict:
    """GET a JSON document. Tests replace this function."""
    response = _client.get(url, params=params)
    response.raise_for_status()
    return response.json()


class PlaceNotFound(Exception):
    pass


@dataclass(frozen=True)
class Place:
    name: str
    region: str
    country: str
    country_code: str
    latitude: float
    longitude: float
    timezone: str

    @property
    def label(self) -> str:
        return ", ".join(part for part in (self.name, self.region, self.country) if part)


def find_place(city: str, country: str = "") -> tuple[Place, list[str]]:
    """Returns the best match for a city, plus labels of other places with the same name.

    Raises PlaceNotFound if nothing matches, and httpx.HTTPError if the service can't be reached.
    """
    results = get_json(GEOCODE_URL, {"name": city.strip(), "count": 10, "language": "en", "format": "json"}).get("results") or []
    places = [
        Place(
            name=r.get("name", ""),
            region=r.get("admin1", ""),
            country=r.get("country", ""),
            country_code=r.get("country_code", ""),
            latitude=r["latitude"],
            longitude=r["longitude"],
            timezone=r.get("timezone", "UTC"),
        )
        for r in results
    ]
    if country.strip():
        wanted = country.strip().lower()
        places = [p for p in places if wanted in (p.country.lower(), p.country_code.lower())]
    if not places:
        where = f" in {country}" if country.strip() else ""
        raise PlaceNotFound(f'No place called "{city}"{where} was found.')
    others = [p.label for p in places[1:4] if p.country != places[0].country or p.region != places[0].region]
    return places[0], others
