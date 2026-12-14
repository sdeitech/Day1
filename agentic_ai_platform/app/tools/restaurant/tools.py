from datetime import date

from pydantic import BaseModel, Field

from app.integrations.base_integration import IntegrationError
from app.integrations.restaurant_api import SandboxRestaurantProvider
from app.tools.tool_registry import Tool, ToolContext
from app.validators.response_validator import is_verified_booking


class RestaurantSearchInput(BaseModel):
    city: str = Field(min_length=1, max_length=100)
    date: date
    time: str = Field(pattern=r"^\d{2}:\d{2}$")
    party_size: int = Field(ge=1, le=20)
    cuisine: str | None = Field(default=None, max_length=50)


class RestaurantOption(BaseModel):
    option_id: str
    name: str
    available_times: list[str] = Field(min_length=1)


class RestaurantBookInput(BaseModel):
    option: RestaurantOption
    date: date
    time: str = Field(pattern=r"^\d{2}:\d{2}$")
    party_size: int = Field(ge=1, le=20)
    contact_name: str = Field(min_length=1, max_length=100)


class RestaurantSearchTool(Tool):
    name = "restaurant_search"
    description = "Find restaurants with real-time table availability for a city, date, time and party size."
    input_model = RestaurantSearchInput
    category = "restaurant"
    output_description = "options: list of {option_id, name, cuisine, rating, available_times}"

    def __init__(self, provider: SandboxRestaurantProvider):
        self.provider = provider

    def run(self, p: RestaurantSearchInput, ctx: ToolContext) -> dict:
        opts = self.provider.search(p.city, p.date.isoformat(), p.time, p.party_size, p.cuisine)
        return {"options": opts, "provider": self.provider.provider_name, "sandbox": True}


class RestaurantBookTool(Tool):
    name = "restaurant_book"
    description = "Reserve a table at a selected restaurant. Requires explicit user confirmation."
    input_model = RestaurantBookInput
    side_effect = True
    requires_confirmation = True
    category = "restaurant"
    output_description = "verified booking: confirmation_id, status, venue, date, time, party_size"

    def __init__(self, provider: SandboxRestaurantProvider):
        self.provider = provider

    def run(self, p: RestaurantBookInput, ctx: ToolContext) -> dict:
        rec = self.provider.book(
            ctx.idempotency_key, p.option.model_dump(), p.date.isoformat(), p.time, p.party_size, p.contact_name
        )
        # Read the booking back from the provider before telling the user it worked.
        data = {**self.provider.verify(rec["confirmation_id"]), "verified": True, "provider": self.provider.provider_name}
        if not is_verified_booking(data):
            raise IntegrationError(f"Provider reports booking status '{data.get('status')}'")
        return data
