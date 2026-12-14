"""Exchange rates via Frankfurter (ECB reference rates, no API key, updated once per working day)."""
from __future__ import annotations

from .base_integration import BaseIntegration, IntegrationError


class FrankfurterRates(BaseIntegration):
    provider_name = "frankfurter"
    URL = "https://api.frankfurter.dev/v1/latest"

    def convert(self, base: str, target: str, amount: float) -> dict:
        data = self.get_json(self.URL, {"base": base, "symbols": target})
        rate = (data.get("rates") or {}).get(target)
        if not isinstance(rate, (int, float)) or rate <= 0:
            raise IntegrationError(f"No rate available for {base}->{target}")
        return {
            "base": base,
            "target": target,
            "rate": rate,
            "amount": amount,
            "converted": round(amount * rate, 4),
            "rate_date": data.get("date"),
            "note": "European Central Bank reference rate, published once per working day.",
        }
