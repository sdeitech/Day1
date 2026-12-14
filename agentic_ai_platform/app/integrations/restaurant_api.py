"""Restaurant reservations. SANDBOX: test availability, no real reservation is made.

To go live, write a class with the same search / book / verify methods for a real provider and
register it in services/agent_service.py."""
from __future__ import annotations

from .base_integration import SandboxBookingStore, stable_number

_RESTAURANTS = [("Saffron House", "North Indian"), ("The Olive Table", "Italian"), ("Jade Garden", "Chinese"),
                ("Copper Pot", "Continental"), ("Banana Leaf", "South Indian"), ("Brew & Bite", "Cafe")]


class SandboxRestaurantProvider:
    provider_name = "sandbox-restaurants"

    def __init__(self) -> None:
        self.bookings = SandboxBookingStore()

    def search(self, city: str, date: str, time: str, party_size: int, cuisine: str | None = None) -> list[dict]:
        hh, mm = map(int, time.split(":"))
        options = []
        for i, (name, kind) in enumerate(_RESTAURANTS):
            n = stable_number(city, name, date)
            if (cuisine and cuisine.lower() not in kind.lower()) or n % 5 == 0:  # some places are full
                continue
            slots = [f"{(hh + d) % 24:02d}:{mm:02d}" for d in (0, 1) if (n >> d) % 3]
            if slots and party_size <= 8:
                options.append({"option_id": f"r{i + 1}", "name": f"{name}, {city.title()}", "cuisine": kind,
                                "rating": round(3.8 + (n % 12) / 10, 1), "available_times": slots})
        return options[:4]

    def book(self, idempotency_key: str, option: dict, date: str, time: str, party_size: int, contact_name: str) -> dict:
        slot = time if time in option["available_times"] else option["available_times"][0]
        return self.bookings.create(idempotency_key, {"type": "restaurant", "venue": option["name"], "date": date,
                                                      "time": slot, "party_size": party_size, "contact_name": contact_name})

    def verify(self, confirmation_id: str) -> dict:
        return self.bookings.get(confirmation_id)
