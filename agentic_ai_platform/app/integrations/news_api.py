"""Latest news via NewsAPI (newsapi.org). Needs NEWS_API_KEY; the free plan is for development only."""
from __future__ import annotations

from .base_integration import BaseIntegration, IntegrationError


class NewsAPI(BaseIntegration):
    provider_name = "newsapi"
    URL = "https://newsapi.org/v2"

    def __init__(self, api_key: str, default_country: str = "in", **kw):
        super().__init__(**kw)
        self.api_key = api_key
        self.default_country = default_country

    def headlines(self, topic: str | None = None, country: str | None = None, limit: int = 5) -> dict:
        if not self.api_key:
            raise IntegrationError("not configured: set NEWS_API_KEY in .env")
        headers = {"X-Api-Key": self.api_key}  # header, so the key never appears in URLs or logs
        if topic:
            params = {"q": topic, "language": "en", "sortBy": "publishedAt", "pageSize": limit}
            data = self.get_json(f"{self.URL}/everything", params, headers)
        else:
            params = {"country": (country or self.default_country).lower(), "pageSize": limit}
            data = self.get_json(f"{self.URL}/top-headlines", params, headers)
        if data.get("status") != "ok":
            raise IntegrationError(f"newsapi error: {data.get('code') or data.get('message') or 'unknown'}")
        articles = [
            {"title": a.get("title"), "source": (a.get("source") or {}).get("name"),
             "published_at": a.get("publishedAt"), "url": a.get("url"), "description": (a.get("description") or "")[:300]}
            for a in data.get("articles") or []
            if a.get("title") and a.get("url", "").startswith(("http://", "https://")) and a.get("title") != "[Removed]"
        ][:limit]
        return {"topic": topic, "country": None if topic else (country or self.default_country).upper(), "articles": articles}
