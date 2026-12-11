from typing import Any
import httpx

from app.config.settings import SERPAPI_API_KEY

SERPAPI_URL = "https://serpapi.com/search.json"


async def serpapi_search(params: dict[str, Any]) -> dict[str, Any]:
    """Execute an async search request against SerpAPI and return parsed JSON."""
    query_params = {**params, "api_key": SERPAPI_API_KEY}
    async with httpx.AsyncClient(timeout=20.0) as client:
        response = await client.get(SERPAPI_URL, params=query_params)
        response.raise_for_status()
        data = response.json()

    if "error" in data:
        raise ValueError(f"SerpAPI error: {data['error']}")
    return data

