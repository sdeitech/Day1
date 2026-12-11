"""Real place search via OpenStreetMap's free Nominatim API
(https://nominatim.org) — no API key, no signup, no billing account.

Used to replace each domain's hardcoded 3-entry mock place list with
real, live place search by name/category/city. Per Nominatim's usage
policy (https://operations.osmfoundation.org/policies/nominatim/), a
descriptive User-Agent is required and request volume must stay low
(this project's own search tools are low-frequency by nature — one
call per user search, not a crawler).

What this does NOT provide, because no free API does: a clinic's real
doctor roster, a hotel's real room inventory/availability, or a
florist's real product catalog. Those remain synthetic (see
`domains/clinic.py`'s `get_doctors`, `domains/florist.py`'s
`get_bouquets`, and the room/slot mock logic) — now deterministically
keyed to the *real* place id this module returns, rather than to a
fixed hardcoded id, but still synthetic data layered on top of a real
place. This is disclosed, not hidden — see docs/Known_Limitations.md.
"""

from __future__ import annotations

import httpx

from ..core.tool_registry import TransientToolError

_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
_TIMEOUT_SECONDS = 8.0
_USER_AGENT = "booking-agent-demo/1.0 (educational project, no production traffic)"


def search_places(query: str, limit: int = 5) -> list[dict]:
    """Real free-text place search. `query` should already include a
    category hint and location, e.g. "dermatology clinic Pune" or
    "hotel Goa" — Nominatim matches against real OSM place names/tags.
    """
    try:
        response = httpx.get(
            _SEARCH_URL,
            params={"q": query, "format": "json", "limit": limit, "addressdetails": 1},
            headers={"User-Agent": _USER_AGENT},
            timeout=_TIMEOUT_SECONDS,
        )
    except httpx.TimeoutException as exc:
        raise TransientToolError(f"OpenStreetMap search timed out: {exc}") from exc
    except httpx.TransportError as exc:
        raise TransientToolError(f"OpenStreetMap search connection error: {exc}") from exc

    if response.status_code in (429, 500, 502, 503, 504):
        raise TransientToolError(f"OpenStreetMap API returned {response.status_code}: {response.text[:200]}")
    if response.status_code >= 400:
        raise RuntimeError(f"OpenStreetMap API error {response.status_code}: {response.text[:200]}")

    results = response.json()
    places = []
    for item in results:
        display_name = item.get("display_name", "")
        places.append(
            {
                "place_id": f"osm:{item['place_id']}",
                "name": display_name.split(",")[0] if display_name else item.get("name", "Unknown"),
                "display_name": display_name,
                "lat": item.get("lat"),
                "lon": item.get("lon"),
            }
        )
    return places
