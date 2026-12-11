"""Real web search via Google's Custom Search JSON API
(https://developers.google.com/custom-search/v1/overview).

This is the genuinely-free-but-not-keyless option: Google gives 100
free search queries per day with an API key + a Programmable Search
Engine (CSE) id — no billing account required for that quota, unlike
Google's Places/Maps APIs. Strictly optional and additive: see
`domains/common_tools.py` — a domain only registers the `web_search`
tool when both `GOOGLE_SEARCH_API_KEY` and `GOOGLE_SEARCH_CSE_ID` are
set; unset, every domain works exactly as before with no web-search
tool offered to the model at all.
"""

from __future__ import annotations

import httpx

from ..core.tool_registry import TransientToolError

_SEARCH_URL = "https://www.googleapis.com/customsearch/v1"
_TIMEOUT_SECONDS = 8.0


def search(query: str, api_key: str, cse_id: str, num: int = 5) -> list[dict]:
    try:
        response = httpx.get(
            _SEARCH_URL,
            params={"key": api_key, "cx": cse_id, "q": query, "num": num},
            timeout=_TIMEOUT_SECONDS,
        )
    except httpx.TimeoutException as exc:
        raise TransientToolError(f"Google Search request timed out: {exc}") from exc
    except httpx.TransportError as exc:
        raise TransientToolError(f"Google Search connection error: {exc}") from exc

    if response.status_code in (429, 500, 502, 503, 504):
        raise TransientToolError(f"Google Search API returned {response.status_code}: {response.text[:200]}")
    if response.status_code == 403:
        raise RuntimeError(
            "Google Search API rejected the request (403) — check GOOGLE_SEARCH_API_KEY/"
            "GOOGLE_SEARCH_CSE_ID, or the free 100-queries/day quota may be exhausted"
        )
    if response.status_code >= 400:
        raise RuntimeError(f"Google Search API error {response.status_code}: {response.text[:200]}")

    body = response.json()
    items = body.get("items", [])
    return [{"title": item.get("title"), "link": item.get("link"), "snippet": item.get("snippet")} for item in items]
