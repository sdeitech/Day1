"""In-memory mock of the Flourish flower-shopping API (catalogue, cart, checkout, tracking)."""

from __future__ import annotations

import copy
import threading
import uuid
from datetime import date, datetime, timedelta
from typing import Any

from . import mock_data
from ..storage import NullStore
from .base import ServiceError
from .util import Clock, FailureInjector, parse_date, with_failures

PAYMENT_METHODS = {
    # Tokens for payment methods already saved on the user's Flourish account.
    # The agent never sees or handles card numbers.
    "saved_card": "Saved card on file",
    "saved_upi": "Saved UPI ID on file",
    "cash_on_delivery": "Cash on delivery",
}
OCCASION_ALIASES = {
    "bday": "birthday", "b'day": "birthday", "wedding anniversary": "anniversary",
    "congrats": "congratulations", "promotion": "congratulations", "graduation": "congratulations",
    "feel better": "get well", "get well soon": "get well", "condolence": "sympathy", "funeral": "sympathy",
    "thanks": "thank you", "housewarming": "new home", "baby": "new baby", "love": "romance",
}


def normalize_occasion(value: str | None) -> str | None:
    if not value:
        return None
    v = value.strip().lower()
    return OCCASION_ALIASES.get(v, v)


class MockFlourishProvider:
    def __init__(self, clock: Clock, failures: FailureInjector | None = None, store: Any = None):
        self.clock = clock
        self.store = store or NullStore()
        self.failures = failures or FailureInjector(0)
        self._products = {p["product_id"]: copy.deepcopy(p) for p in mock_data.FLOWERS}
        for r in self.store.all("stock"):  # stock left after earlier orders
            if r["id"] in self._products:
                self._products[r["id"]]["stock"] = r["data"]
        self._carts: dict[str, list[dict[str, Any]]] = {r["id"]: r["data"] for r in self.store.all("cart")}
        self._orders: dict[str, dict[str, Any]] = {r["id"]: r["data"] for r in self.store.all("order")}
        self._lock = threading.RLock()

    # ------------------------------------------------------------------ helpers
    def _save_cart(self, user_id: str) -> None:
        self.store.put("cart", user_id, self._carts.get(user_id, []), user_id)

    def _product(self, product_id: str) -> dict[str, Any]:
        p = self._products.get(product_id)
        if not p:
            raise ServiceError(f"Product '{product_id}' not found.", code="not_found")
        return p

    @staticmethod
    def _summary(p: dict[str, Any]) -> dict[str, Any]:
        return {
            "product_id": p["product_id"], "name": p["name"], "price_inr": p["price"],
            "flower_type": p["flower_type"], "colors": p["colors"], "occasions": p["occasions"],
            "rating": p["rating"], "in_stock": p["stock"] > 0, "sizes": list(p["sizes"]),
            "description": p["description"],
        }

    def _check_city(self, city: str | None) -> None:
        if city and city.strip().title() not in mock_data.FLOWER_DELIVERY_CITIES:
            raise ServiceError(
                f"Flourish does not deliver to '{city}'.", code="undeliverable",
                details={"supported_cities": mock_data.FLOWER_DELIVERY_CITIES},
            )

    def _delivery_slots_for(self, day: date) -> list[str]:
        now = self.clock.now()
        if day < now.date():
            raise ServiceError("Delivery date is in the past.", code="invalid_argument")
        if day > now.date() + timedelta(days=30):
            raise ServiceError("Deliveries can be scheduled up to 30 days ahead.", code="invalid_argument")
        slots = list(mock_data.DELIVERY_SLOTS)
        if day == now.date():
            if now.hour >= mock_data.SAME_DAY_CUTOFF_HOUR:
                slots = ["midnight"] if now.hour < 22 else []
            else:
                slots = [s for s in slots if int(mock_data.DELIVERY_SLOTS[s][:2]) > now.hour]
        return slots

    def _price_line(self, p: dict[str, Any], size: str, quantity: int, add_ons: list[str]) -> dict[str, Any]:
        unit = p["price"] + p["sizes"][size]
        add_on_items = [{"key": k, **mock_data.FLOWER_ADD_ONS[k]} for k in add_ons]
        add_on_total = sum(a["price"] for a in add_on_items)
        return {"unit_price_inr": unit, "add_ons": add_on_items,
                "line_total_inr": unit * quantity + add_on_total}

    def _cart_view(self, user_id: str) -> dict[str, Any]:
        lines = self._carts.get(user_id, [])
        subtotal = sum(l["line_total_inr"] for l in lines)
        return {"lines": copy.deepcopy(lines), "item_count": sum(l["quantity"] for l in lines),
                "subtotal_inr": subtotal,
                "note": "Delivery fee depends on the delivery slot and is added at checkout."}

    # ------------------------------------------------------------------ API
    @with_failures("search_flowers")
    def search_flowers(self, query=None, occasion=None, min_price=None, max_price=None, colors=None,
                       flower_type=None, delivery_city=None, limit=6):
        self._check_city(delivery_city)
        occ = normalize_occasion(occasion)
        q = (query or "").lower().split()
        wanted_colors = {c.lower() for c in colors or []}
        scored = []
        for p in self._products.values():
            if min_price is not None and p["price"] < min_price:
                continue
            if max_price is not None and p["price"] > max_price:
                continue
            if flower_type and flower_type.lower().rstrip("s") != p["flower_type"]:
                continue
            if wanted_colors and not wanted_colors & set(p["colors"]):
                continue
            haystack = " ".join([p["name"], p["description"], p["flower_type"], *p["colors"], *p["occasions"]]).lower()
            if q and not any(term in haystack for term in q):
                continue
            score = p["rating"]
            if occ:
                if occ in p["occasions"]:
                    score += 3
                elif occ == "sympathy" or "sympathy" in p["occasions"]:
                    continue  # never suggest funeral flowers for a party, or vice versa
            score += 1 if p["stock"] > 0 else -5
            scored.append((score, p))
        scored.sort(key=lambda t: -t[0])
        limit = max(1, min(int(limit or 6), 15))
        return [self._summary(p) for _, p in scored[:limit]]

    @with_failures("get_flower_details")
    def get_flower_details(self, product_id):
        p = self._product(product_id)
        return {
            **self._summary(p),
            "stems": p["stems"],
            "size_options": [{"size": s, "price_inr": p["price"] + extra} for s, extra in p["sizes"].items()],
            "add_on_options": [{"key": k, **v} for k, v in mock_data.FLOWER_ADD_ONS.items()],
            "stock": p["stock"],
            "delivery": {
                "cities": mock_data.FLOWER_DELIVERY_CITIES,
                "slots": mock_data.DELIVERY_SLOTS,
                "slot_fees_inr": mock_data.DELIVERY_FEES,
                "same_day_cutoff": f"{mock_data.SAME_DAY_CUTOFF_HOUR}:00",
            },
            "care_tips": "Trim stems at an angle and change the water every two days.",
        }

    @with_failures("check_flower_availability")
    def check_flower_availability(self, product_id, quantity=1, delivery_date=None, delivery_city=None):
        p = self._product(product_id)
        self._check_city(delivery_city)
        result: dict[str, Any] = {
            "product_id": product_id, "name": p["name"], "requested_quantity": quantity,
            "in_stock": p["stock"] >= quantity, "stock_available": p["stock"], "price_inr": p["price"],
        }
        if delivery_date:
            slots = self._delivery_slots_for(parse_date(delivery_date, "delivery_date"))
            result["delivery_date"] = delivery_date
            result["delivery_slots"] = [{"slot": s, "window": mock_data.DELIVERY_SLOTS[s],
                                         "fee_inr": mock_data.DELIVERY_FEES[s]} for s in slots]
            if not slots:
                result["note"] = "No delivery slots left for that date; suggest the next day."
        if not result["in_stock"]:
            alternatives = self.search_flowers(occasion=(p["occasions"] or [None])[0], limit=3)
            result["alternatives"] = [a for a in alternatives if a["product_id"] != product_id and a["in_stock"]]
        return result

    @with_failures("add_to_cart")
    def add_to_cart(self, user_id, product_id, quantity=1, size=None, add_ons=None):
        with self._lock:
            p = self._product(product_id)
            size = (size or "standard").lower()
            if size not in p["sizes"]:
                raise ServiceError(f"Size '{size}' not offered. Options: {list(p['sizes'])}.", code="invalid_argument")
            add_ons = [a.lower() for a in add_ons or []]
            unknown = [a for a in add_ons if a not in mock_data.FLOWER_ADD_ONS]
            if unknown:
                raise ServiceError(f"Unknown add-ons {unknown}. Options: {list(mock_data.FLOWER_ADD_ONS)}.",
                                   code="invalid_argument")
            if quantity < 1 or quantity > 20:
                raise ServiceError("Quantity must be between 1 and 20.", code="invalid_argument")
            in_cart = sum(l["quantity"] for l in self._carts.get(user_id, []) if l["product_id"] == product_id)
            if p["stock"] < in_cart + quantity:
                raise ServiceError(f"Only {p['stock']} left in stock.", code="out_of_stock",
                                   details={"stock_available": p["stock"]})
            line = {"line_id": f"LN-{uuid.uuid4().hex[:6].upper()}", "product_id": product_id,
                    "name": p["name"], "size": size, "quantity": quantity,
                    **self._price_line(p, size, quantity, add_ons)}
            self._carts.setdefault(user_id, []).append(line)
            self._save_cart(user_id)
            return {"added": line, "cart": self._cart_view(user_id)}

    @with_failures("get_cart_details")
    def get_cart_details(self, user_id):
        return self._cart_view(user_id)

    @with_failures("remove_from_cart")
    def remove_from_cart(self, user_id, line_id):
        with self._lock:
            lines = self._carts.get(user_id, [])
            remaining = [l for l in lines if l["line_id"] != line_id]
            if len(remaining) == len(lines):
                raise ServiceError(f"Cart line '{line_id}' not found.", code="not_found")
            self._carts[user_id] = remaining
            self._save_cart(user_id)
            return self._cart_view(user_id)

    @with_failures("checkout_order")
    def checkout_order(self, user_id, recipient, delivery, gift_message=None, payment_method="saved_card"):
        with self._lock:
            lines = self._carts.get(user_id) or []
            if not lines:
                raise ServiceError("Cart is empty.", code="empty_cart")
            if payment_method not in PAYMENT_METHODS:
                raise ServiceError(f"Unsupported payment method. Options: {list(PAYMENT_METHODS)}.",
                                   code="invalid_argument")
            missing = [k for k in ("name", "phone") if not (recipient or {}).get(k)]
            missing += [f"delivery.{k}" for k in ("address", "city", "date", "slot") if not (delivery or {}).get(k)]
            if missing:
                raise ServiceError(f"Missing checkout details: {missing}.", code="missing_details")
            self._check_city(delivery["city"])
            slot = delivery["slot"].lower()
            day = parse_date(delivery["date"], "delivery.date")
            if slot not in self._delivery_slots_for(day):
                raise ServiceError(f"Delivery slot '{slot}' is not available on {day}.", code="slot_unavailable",
                                   details={"available": self._delivery_slots_for(day)})
            for l in lines:  # re-validate stock at the moment of purchase
                if self._products[l["product_id"]]["stock"] < l["quantity"]:
                    raise ServiceError(f"'{l['name']}' just went out of stock.", code="out_of_stock")
            for l in lines:
                self._products[l["product_id"]]["stock"] -= l["quantity"]
                self.store.put("stock", l["product_id"], self._products[l["product_id"]]["stock"])

            subtotal = sum(l["line_total_inr"] for l in lines)
            fee = mock_data.DELIVERY_FEES[slot]
            order_id = f"FLR-{uuid.uuid4().hex[:8].upper()}"
            order = {
                "order_id": order_id, "user_id": user_id, "status": "confirmed",
                "placed_at": self.clock.now().isoformat(), "lines": copy.deepcopy(lines),
                "recipient": recipient,
                "delivery": {**delivery, "slot": slot, "window": mock_data.DELIVERY_SLOTS[slot]},
                "gift_message": gift_message, "payment_method": PAYMENT_METHODS[payment_method],
                "subtotal_inr": subtotal, "delivery_fee_inr": fee, "total_inr": subtotal + fee,
                "tracking_id": f"TRK{uuid.uuid4().hex[:10].upper()}",
                "payment_status": "pay_on_delivery" if payment_method == "cash_on_delivery" else "paid",
            }
            self._orders[order_id] = order
            self._carts[user_id] = []
            self.store.put("order", order_id, order, user_id)
            self._save_cart(user_id)
            return {**copy.deepcopy(order), "tracking_url": f"https://flourish.example/track/{order['tracking_id']}"}

    @with_failures("track_flower_order")
    def track_flower_order(self, user_id, order_id):
        order = self._orders.get(order_id)
        if not order or order["user_id"] != user_id:
            raise ServiceError(f"Order '{order_id}' not found.", code="not_found")
        day = date.fromisoformat(order["delivery"]["date"])
        start_s, end_s = order["delivery"]["window"].split("-")
        tz = self.clock.tz
        start = datetime.combine(day, datetime.strptime(start_s, "%H:%M").time(), tzinfo=tz)
        end = datetime.combine(day, datetime.strptime(end_s, "%H:%M").time(), tzinfo=tz)
        now = self.clock.now()
        if now >= end:
            status = "delivered"
        elif now >= start:
            status = "out_for_delivery"
        elif now >= start - timedelta(hours=3):
            status = "being_arranged"
        else:
            status = "confirmed"
        if order["status"] != status:
            order["status"] = status
            self.store.put("order", order_id, order, user_id)
        return {
            "order_id": order_id, "tracking_id": order["tracking_id"], "status": status,
            "delivery_date": order["delivery"]["date"], "delivery_window": order["delivery"]["window"],
            "recipient": order["recipient"]["name"], "total_inr": order["total_inr"],
            "timeline": ["confirmed", "being_arranged", "out_for_delivery", "delivered"],
        }
