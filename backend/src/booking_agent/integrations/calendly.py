"""Real Calendly API v2 integration (optional).

Unlike every domain's mock service, this module makes genuine HTTP
calls to Calendly's live API (`https://api.calendly.com`) using a
personal access token. It is wired in only if `CALENDLY_API_KEY` is
set — see `domains/clinic.py`'s conditional tool registration — so the
clinic domain works exactly as it did before (mock-only) when this is
left unconfigured, which is the common case in this project's own
test/demo environment (no Calendly account was available to verify
this against the real API — see docs/Known_Limitations.md).

Calendly's public API does not support directly creating a booking on
someone's behalf via a simple POST — real Calendly bookings happen on
the invitee visiting a scheduling link in a browser. So this
integration's tool is read-only: it fetches the clinic's real,
currently-active Calendly event types and their real scheduling URLs,
which the agent can hand to the user to complete the booking
themselves on Calendly — genuine real-time external data, not a
synthetic stand-in for one.
"""

from __future__ import annotations

import httpx

from ..core.tool_registry import TransientToolError

_API_BASE = "https://api.calendly.com"
_TIMEOUT_SECONDS = 8.0


class CalendlyError(RuntimeError):
    """Non-transient Calendly API error (bad token, not found, etc.)."""


def _headers(api_key: str) -> dict:
    return {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}


def _request(method: str, path: str, api_key: str, **kwargs) -> dict:
    try:
        response = httpx.request(
            method, f"{_API_BASE}{path}", headers=_headers(api_key), timeout=_TIMEOUT_SECONDS, **kwargs
        )
    except httpx.TimeoutException as exc:
        raise TransientToolError(f"Calendly API timed out: {exc}") from exc
    except httpx.TransportError as exc:
        raise TransientToolError(f"Calendly API connection error: {exc}") from exc

    if response.status_code in (429, 500, 502, 503, 504):
        raise TransientToolError(f"Calendly API returned {response.status_code}: {response.text[:200]}")
    if response.status_code == 401:
        raise CalendlyError("Calendly API key is invalid or expired")
    if response.status_code >= 400:
        raise CalendlyError(f"Calendly API error {response.status_code}: {response.text[:200]}")
    return response.json()


def get_current_user(api_key: str) -> dict:
    """GET /users/me — the real, authenticated Calendly account's profile."""
    body = _request("GET", "/users/me", api_key)
    resource = body["resource"]
    return {"uri": resource["uri"], "name": resource["name"], "scheduling_url": resource["scheduling_url"]}


def list_event_types(api_key: str, user_uri: str) -> list[dict]:
    """GET /event_types?user=<uri> — the real, currently-active booking
    links this Calendly account has published, each a genuine URL a
    patient could open right now to actually schedule an appointment.
    """
    body = _request("GET", "/event_types", api_key, params={"user": user_uri, "active": "true"})
    return [
        {
            "name": item["name"],
            "duration_minutes": item["duration"],
            "scheduling_url": item["scheduling_url"],
        }
        for item in body.get("collection", [])
    ]
