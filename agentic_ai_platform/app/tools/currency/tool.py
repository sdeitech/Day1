from pydantic import BaseModel, Field

from app.integrations.currency_api import FrankfurterRates
from app.tools.tool_registry import Tool, ToolContext


class CurrencyInput(BaseModel):
    base: str = Field(pattern=r"^[A-Z]{3}$")
    target: str = Field(pattern=r"^[A-Z]{3}$")
    amount: float = Field(default=1.0, gt=0, le=1e12)


class ExchangeRateTool(Tool):
    name = "currency_exchange_rate"
    description = "Latest reference exchange rate between two currencies, with optional amount conversion."
    input_model = CurrencyInput
    category = "realtime"
    output_description = "base, target, rate, amount, converted, rate_date"

    def __init__(self, client: FrankfurterRates):
        self.client = client

    def run(self, params: CurrencyInput, ctx: ToolContext) -> dict:
        return {**self.client.convert(params.base, params.target, params.amount), "provider": self.client.provider_name}
