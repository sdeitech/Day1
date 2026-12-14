from pydantic import BaseModel, Field

from app.integrations.news_api import NewsAPI
from app.tools.tool_registry import Tool, ToolContext


class NewsInput(BaseModel):
    topic: str | None = Field(default=None, max_length=100)
    country: str | None = Field(default=None, pattern=r"^[A-Za-z]{2}$")


class LatestNewsTool(Tool):
    name = "news_latest"
    description = "Latest news headlines, either top headlines for a country or recent articles on a topic."
    input_model = NewsInput
    category = "realtime"
    output_description = "articles: list of {title, source, published_at, url, description}"
    auth = "api_key (NEWS_API_KEY)"

    def __init__(self, client: NewsAPI):
        self.client = client

    def run(self, params: NewsInput, ctx: ToolContext) -> dict:
        return {**self.client.headlines(params.topic, params.country), "provider": self.client.provider_name}
