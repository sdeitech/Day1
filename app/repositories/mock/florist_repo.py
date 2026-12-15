"""In-memory mock implementation of FloristRepository."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from app.core.exceptions import GuardrailViolationError, ToolExecutionError, ValidationError
from app.repositories.interfaces import FloristRepository


class MockFloristRepository(FloristRepository):
    """Mock florist catalog, stock, delivery zones, and idempotent order store."""

    def __init__(self) -> None:
        self.products: dict[str, dict[str, Any]] = {
            "FLW-ROSE-RED": {
                "product_id": "FLW-ROSE-RED",
                "name": "Red Roses",
                "category": "roses",
                "unit_price": 60.0,
                "stock": 50,
                "bouquet_styles": ["classic wrap", "luxury box", "hand-tied"],
            },
            "FLW-LILY-WHT": {
                "product_id": "FLW-LILY-WHT",
                "name": "White Lilies",
                "category": "lilies",
                "unit_price": 85.0,
                "stock": 20,
                "bouquet_styles": ["classic wrap", "glass vase", "hand-tied"],
            },
            "FLW-TULIP-MIX": {
                "product_id": "FLW-TULIP-MIX",
                "name": "Mixed Tulips",
                "category": "tulips",
                "unit_price": 75.0,
                "stock": 15,
                "bouquet_styles": ["classic wrap", "hand-tied"],
            },
            "FLW-ORCHID-PUR": {
                "product_id": "FLW-ORCHID-PUR",
                "name": "Purple Orchids",
                "category": "orchids",
                "unit_price": 120.0,
                "stock": 0,  # Out of stock by default to test alternative suggestions
                "bouquet_styles": ["luxury box", "glass vase"],
            },
        }
        self.serviceable_zones: dict[str, float] = {
            "bangalore": 100.0,
            "indiranagar": 80.0,
            "koramangala": 80.0,
            "whitefield": 120.0,
            "mumbai": 150.0,
            "delhi": 150.0,
        }
        self.orders: dict[str, dict[str, Any]] = {}
        self.idempotency_index: dict[str, str] = {}

    def search_flowers(self, query: str) -> list[dict[str, Any]]:
        q = query.strip().lower()
        matches = [
            dict(p)
            for p in self.products.values()
            if q in p["name"].lower() or q in p["category"].lower() or p["category"].lower() in q or q in p["product_id"].lower()
        ]
        return matches

    def get_product_details(self, product_id: str) -> dict[str, Any] | None:
        p = self.products.get(product_id)
        return dict(p) if p else None

    def check_inventory(self, product_id: str, quantity: int) -> dict[str, Any]:
        p = self.products.get(product_id)
        if not p:
            raise ValidationError(f"Product '{product_id}' not found.")
        if quantity <= 0:
            raise ValidationError("Quantity must be greater than zero.")
        in_stock = p["stock"] >= quantity
        alternatives = [
            {"product_id": alt["product_id"], "name": alt["name"], "stock": alt["stock"], "unit_price": alt["unit_price"]}
            for alt in self.products.values()
            if alt["product_id"] != product_id and alt["stock"] >= quantity
        ]
        return {
            "product_id": product_id,
            "name": p["name"],
            "requested_quantity": quantity,
            "available_stock": p["stock"],
            "sufficient": in_stock,
            "alternatives": [] if in_stock else alternatives,
        }

    def check_delivery_availability(self, location: str, delivery_date: str) -> dict[str, Any]:
        try:
            d = date.fromisoformat(delivery_date)
        except ValueError as exc:
            raise ValidationError(f"Invalid delivery date '{delivery_date}'.") from exc
        if d < date.today():
            return {"deliverable": False, "reason": f"Delivery date {delivery_date} is in the past.", "delivery_fee": 0.0}
        loc_lower = location.strip().lower()
        for zone, fee in self.serviceable_zones.items():
            if zone in loc_lower:
                return {"deliverable": True, "zone": zone.title(), "delivery_date": delivery_date, "delivery_fee": fee}
        return {"deliverable": False, "reason": f"Delivery not available for '{location}'.", "delivery_fee": 0.0}

    def find_order_by_idempotency(self, idempotency_key: str) -> dict[str, Any] | None:
        oid = self.idempotency_index.get(idempotency_key)
        return dict(self.orders[oid]) if oid and oid in self.orders else None

    def create_order(
        self,
        *,
        user_id: str,
        customer_name: str,
        customer_contact: str,
        recipient_name: str,
        product_id: str,
        bouquet_preference: str,
        quantity: int,
        delivery_date: str,
        delivery_location: str,
        total_amount: float,
        idempotency_key: str,
    ) -> dict[str, Any]:
        existing = self.find_order_by_idempotency(idempotency_key)
        if existing:
            return existing

        p = self.products.get(product_id)
        if not p:
            raise ValidationError(f"Product '{product_id}' not found.")
        if p["stock"] < quantity:
            raise ToolExecutionError(f"Insufficient stock for {p['name']} (available: {p['stock']}).", retryable=False)

        p["stock"] -= quantity
        order_id = f"ORD-{uuid.uuid4().hex[:8].upper()}"
        record = {
            "order_id": order_id,
            "user_id": user_id,
            "customer_name": customer_name,
            "customer_contact": customer_contact,
            "recipient_name": recipient_name,
            "product_id": product_id,
            "product_name": p["name"],
            "bouquet_preference": bouquet_preference,
            "quantity": quantity,
            "delivery_date": delivery_date,
            "delivery_location": delivery_location,
            "total_amount": round(total_amount, 2),
            "status": "confirmed",
            "idempotency_key": idempotency_key,
        }
        self.orders[order_id] = record
        self.idempotency_index[idempotency_key] = order_id
        return dict(record)

    def get_order(self, order_id: str) -> dict[str, Any] | None:
        o = self.orders.get(order_id)
        return dict(o) if o else None

    def cancel_order(self, order_id: str, user_id: str) -> dict[str, Any]:
        o = self.orders.get(order_id)
        if not o:
            raise ValidationError(f"Order '{order_id}' not found.")
        if o["user_id"] != user_id:
            raise GuardrailViolationError("Unauthorized: cannot cancel another customer's order.")
        if o["status"] != "cancelled":
            o["status"] = "cancelled"
            if o["product_id"] in self.products:
                self.products[o["product_id"]]["stock"] += o["quantity"]
        return dict(o)
