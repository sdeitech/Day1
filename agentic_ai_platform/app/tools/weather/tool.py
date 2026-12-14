from pydantic import BaseModel, Field

from app.integrations.weather_api import OpenMeteoWeather
from app.tools.tool_registry import Tool, ToolContext


class WeatherInput(BaseModel):
    location: str = Field(min_length=1, max_length=100)


class CurrentWeatherTool(Tool):
    name = "weather_current"
    description = "Current weather conditions and today's high/low for a named place."
    input_model = WeatherInput
    category = "realtime"
    output_description = "location, temperature_c, feels_like_c, conditions, humidity_pct, wind, today min/max, observed_at"

    def __init__(self, client: OpenMeteoWeather):
        self.client = client

    def run(self, params: WeatherInput, ctx: ToolContext) -> dict:
        return {**self.client.current(params.location), "provider": self.client.provider_name}
