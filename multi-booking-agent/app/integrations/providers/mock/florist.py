"""MOCK florist provider systems (dev/test only). Prices in INR minor units (paise)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from app.integrations.contracts import ProviderRecord
from app.integrations.providers.mock.base import MockProviderBase

PROVIDER_TZ = ZoneInfo("Asia/Kolkata")
TAX_RATE_BP = 500  # 5.00% in basis points
SAME_DAY_CUTOFF_HOUR = 14


class MockFloristAdapter(MockProviderBase):
    domain = "florist"
    ref_prefix = "FLR"
    initial_status = "PLACED"
    unavailable_code = "PRODUCT_UNAVAILABLE"

    def __init__(self, provider_key: str, display_name: str, cities: list[str],
                 catalog: dict[tuple[str, str], int], out_of_stock: set[tuple[str, str]],
                 delivery_fee_minor: int, max_stems: int = 300):
        self.provider_key = provider_key
        self.display_name = display_name
        self.cities = cities
        self.catalog = catalog
        self.out_of_stock = out_of_stock
        self.delivery_fee_minor = delivery_fee_minor
        self.max_stems = max_stems

    # --- domain-specific read API (what a real florist API would expose) --------
    def serves(self, city: str) -> bool:
        return city in self.cities

    def products(self, flower: str | None = None, color: str | None = None) -> list[dict[str, Any]]:
        out = []
        for (f, c), price in self.catalog.items():
            if (flower and f != flower) or (color and c != color):
                continue
            out.append({"sku": f"{self.provider_key}:{f}:{c}", "flower": f, "color": c, "unit_price_minor": price,
                        "in_stock": (f, c) not in self.out_of_stock, "max_quantity": self.max_stems})
        return out

    def can_deliver_on(self, delivery_date: date, now_local: datetime) -> bool:
        today = now_local.date()
        if delivery_date < today:
            return False
        if delivery_date == today and now_local.hour >= SAME_DAY_CUTOFF_HOUR:
            return False
        return True

    async def quote(self, flower: str, color: str, quantity: int, revalidation: bool = False) -> dict[str, Any]:
        unit = self.catalog[(flower, color)]
        if revalidation and await self.take_fault("price_change"):
            await self.set_flag("price_increased")  # the new price stays, like a real price change
        if await self.has_flag("price_increased"):
            unit = int(unit * 1.10)
        subtotal = unit * quantity
        tax = (subtotal + self.delivery_fee_minor) * TAX_RATE_BP // 10000
        items = [
            {"type": "PRODUCT", "description": f"{quantity} x {color} {flower}", "quantity": quantity,
             "unit_amount_minor": unit, "total_amount_minor": subtotal},
            {"type": "DELIVERY_FEE", "description": "Delivery", "quantity": 1,
             "unit_amount_minor": self.delivery_fee_minor, "total_amount_minor": self.delivery_fee_minor},
            {"type": "TAX", "description": "GST 5%", "quantity": 1, "unit_amount_minor": tax, "total_amount_minor": tax},
        ]
        return {"items": items, "total_minor": subtotal + self.delivery_fee_minor + tax, "currency": "INR"}

    # --- hooks ----------------------------------------------------------------
    async def check_create(self, details: dict[str, Any]) -> str | None:
        key = (details["flower"], details["color"])
        if key not in self.catalog or key in self.out_of_stock:
            return "PRODUCT_UNAVAILABLE"
        if details["quantity"] > self.max_stems:
            return "PRODUCT_UNAVAILABLE"
        if not self.serves(details["city"]):
            return "OUT_OF_SERVICE_AREA"
        return None

    async def check_change(self, record: ProviderRecord, operation: str, new_details: dict[str, Any]) -> str | None:
        if record.status == "CANCELLED":
            return "ALREADY_CANCELLED"
        today = datetime.now(PROVIDER_TZ).date()
        if date.fromisoformat(record.details["delivery_date"]) <= today:
            return "TOO_LATE_TO_CHANGE"
        if operation == "UPDATE" and not self.serves(new_details["city"]):
            return "OUT_OF_SERVICE_AREA"
        return None

    def tamper(self, details: dict[str, Any]) -> dict[str, Any]:
        return {**details, "quantity": details["quantity"] + 1}


florist_a = MockFloristAdapter(
    provider_key="mock_florist_a",
    display_name="Bloom & Petal (TEST provider)",
    cities=["Bengaluru", "Hyderabad", "Mumbai", "Delhi", "Chennai", "Pune"],
    catalog={
        ("rose", "red"): 6000, ("rose", "white"): 6500, ("rose", "pink"): 6000, ("rose", "yellow"): 5500,
        ("tulip", "red"): 12000, ("tulip", "yellow"): 12000,
        ("lily", "white"): 9000, ("lily", "pink"): 9500,
        ("orchid", "purple"): 15000, ("orchid", "white"): 16000,
        ("sunflower", "yellow"): 8000,
        ("carnation", "red"): 4000, ("carnation", "pink"): 4000, ("carnation", "white"): 4000,
    },
    out_of_stock={("tulip", "red"), ("tulip", "yellow")},
    delivery_fee_minor=14900,
)

florist_b = MockFloristAdapter(
    provider_key="mock_florist_b",
    display_name="City Flowers (TEST provider)",
    cities=["Bengaluru", "Hyderabad", "Mumbai"],
    catalog={
        ("rose", "red"): 5500, ("rose", "white"): 6000,
        ("tulip", "red"): 11000, ("tulip", "pink"): 11000,
        ("lily", "white"): 8500, ("sunflower", "yellow"): 7500, ("carnation", "red"): 3500,
    },
    out_of_stock=set(),
    delivery_fee_minor=9900,
)
