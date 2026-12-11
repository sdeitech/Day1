"""Optional tools any domain can register, kept out of the
domain-independent core since they're real external integrations, not
orchestration logic — a domain opts in by adding the returned
`ToolDefinition` to its own `_TOOL_SPECS` (see clinic.py/hotel.py/
florist.py/food.py), exactly like each domain's own Calendly-style
optional registration.
"""

from __future__ import annotations

import os

from ..core.tool_registry import ToolDefinition
from ..integrations import google_search

_GOOGLE_SEARCH_API_KEY = os.getenv("GOOGLE_SEARCH_API_KEY")
_GOOGLE_SEARCH_CSE_ID = os.getenv("GOOGLE_SEARCH_CSE_ID")


def optional_web_search_tool() -> ToolDefinition | None:
    """Returns the real, live `web_search` tool (Google Custom Search)
    if both required env vars are set, else None — a domain should
    simply skip registering it when this returns None, leaving that
    domain exactly as it behaves with no web-search capability.
    """
    if not (_GOOGLE_SEARCH_API_KEY and _GOOGLE_SEARCH_CSE_ID):
        return None

    def web_search(query: str) -> list[dict]:
        """Search the live web for real-world information this domain's
        own tools don't cover (e.g. a specific business's phone number,
        reviews, or other public facts) — a genuine Google Search API
        call, not a mock.
        """
        return google_search.search(query, _GOOGLE_SEARCH_API_KEY, _GOOGLE_SEARCH_CSE_ID)

    return ToolDefinition(
        name="web_search",
        description=(
            "Search the live web (Google) for real-world information this domain's own "
            "tools don't cover. Use sparingly — only when the user asks something outside "
            "this domain's structured booking flow."
        ),
        input_schema={
            "type": "object",
            "properties": {"query": {"type": "string"}},
            "required": ["query"],
        },
        handler=web_search,
        timeout_seconds=8.0,
        max_retries=2,
        side_effect="read",
    )
