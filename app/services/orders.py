"""Business 2 - Petal & Stem Florist: product catalog and delivery orders."""
from __future__ import annotations

import re
from datetime import date

from app.database import Database
from app.services.common import clean, error, new_reference, now_iso, parse_iso_date

_STOP = {"the", "and", "with", "for", "some", "of", "a", "an", "my", "please", "order", "bouquet", "flowers",
         "flower", "want", "like", "would", "send", "buy"}


def _stem(word: str) -> str:
    if len(word) > 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


def _terms(text: str) -> set[str]:
    return {_stem(w) for w in re.findall(r"[a-z]+", (text or "").lower()) if len(w) > 2 and w not in _STOP}


class OrderService:
    def __init__(self, db: Database, ref_prefix: str = "ORD"):
        self.db = db
        self.ref_prefix = ref_prefix

    # ------------------------------------------------------------------ catalog
    def list_catalog(self, query: str | None = None) -> dict:
        query = clean(query)
        with self.db.connect() as conn:
            rows = [dict(r) for r in conn.execute("SELECT * FROM catalog_items ORDER BY id").fetchall()]
        for r in rows:
            r["in_stock"] = bool(r["in_stock"])
        if query:
            q = query.lower()
            hits = [r for r in rows if q in f"{r['name']} {r['category']} {r['description'] or ''}".lower()]
            if not hits:  # fall back to keyword overlap ("roses" -> "rose")
                terms = _terms(q)
                hits = [r for r in rows if terms & _terms(f"{r['name']} {r['category']} {r['description']}")]
            rows = hits
        out = {"ok": True, "count": len(rows), "items": rows}
        if query:
            out["query"] = query
        return out

    @staticmethod
    def _match_item(items: list[dict], item_name: str) -> dict | None:
        q = item_name.strip().lower()
        for it in items:
            if it["name"].lower() == q:
                return it
        for it in items:
            name = it["name"].lower()
            if q in name or name in q:
                return it
        terms = _terms(q)
        best, best_score = None, 0
        for it in items:
            score = 2 * len(terms & _terms(it["name"])) + len(terms & _terms(f"{it['category']} {it['description']}"))
            if score > best_score:
                best, best_score = it, score
        return best

    # ------------------------------------------------------------------- orders
    def _get(self, conn, order_ref: str) -> dict | None:
        row = conn.execute("SELECT * FROM orders WHERE upper(order_ref) = upper(?)", (order_ref.strip(),)).fetchone()
        return dict(row) if row else None

    @staticmethod
    def _check_date(value, field: str):
        day = parse_iso_date(value)
        if not day:
            return None, error(f"'{value}' is not a valid delivery date. Use YYYY-MM-DD.", field=field)
        if day < date.today():
            return None, error(f"{day.isoformat()} is in the past. Please choose a future delivery date.",
                               field=field)
        return day.isoformat(), None

    def place_order(self, customer_name: str | None = None, item_name: str | None = None,
                    delivery_address: str | None = None, delivery_date: str | None = None,
                    quantity: int | None = 1, customer_phone: str | None = None,
                    gift_message: str | None = None) -> dict:
        required = {"customer_name": clean(customer_name), "item_name": clean(item_name),
                    "delivery_address": clean(delivery_address), "delivery_date": clean(delivery_date)}
        missing = [k for k, v in required.items() if not v]
        if missing:
            return error(f"Missing required field(s): {', '.join(missing)}.", field=missing[0], missing=missing)
        try:
            qty = int(quantity if quantity not in (None, "") else 1)
        except (TypeError, ValueError):
            return error(f"'{quantity}' is not a valid quantity.", field="quantity")
        if qty < 1:
            return error("Quantity must be at least 1.", field="quantity")
        day, err = self._check_date(delivery_date, "delivery_date")
        if err:
            return err

        with self.db.connect() as conn:
            items = [dict(r) for r in conn.execute("SELECT * FROM catalog_items ORDER BY id").fetchall()]
            item = self._match_item(items, required["item_name"])
            listing = ", ".join(f"{i['name']} (${i['price']:.2f})" for i in items if i["in_stock"])
            if not item:
                return error(f"We don't carry '{item_name}'. Available items: {listing}.", field="item_name",
                             available=[i["name"] for i in items if i["in_stock"]])
            if not item["in_stock"]:
                return error(f"Sorry, {item['name']} is currently out of stock. Available items: {listing}.",
                             field="item_name", available=[i["name"] for i in items if i["in_stock"]])
            total = round(float(item["price"]) * qty, 2)
            ref = new_reference(conn, "orders", "order_ref", self.ref_prefix)
            conn.execute(
                "INSERT INTO orders (order_ref, customer_name, customer_phone, delivery_address, delivery_date, "
                "item_name, quantity, total_price, gift_message, status, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)",
                (ref, required["customer_name"], clean(customer_phone), required["delivery_address"], day,
                 item["name"], qty, total, clean(gift_message), now_iso()),
            )
            order = self._get(conn, ref)
        return {"ok": True, "order": order, "unit_price": item["price"],
                "message": f"Order {ref} confirmed: {qty} x {item['name']} for ${total:.2f}."}

    def list_orders(self, order_ref: str | None = None, customer_name: str | None = None) -> dict:
        sql, params = "SELECT * FROM orders WHERE 1=1", []
        if clean(order_ref):
            sql += " AND upper(order_ref) = upper(?)"
            params.append(clean(order_ref))
        if clean(customer_name):
            sql += " AND lower(customer_name) LIKE ?"
            params.append(f"%{clean(customer_name).lower()}%")
        sql += " ORDER BY created_at DESC, id DESC"
        with self.db.connect() as conn:
            rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
        return {"ok": True, "count": len(rows), "orders": rows}

    def update_order(self, order_ref: str | None = None, delivery_date: str | None = None,
                     delivery_address: str | None = None, gift_message: str | None = None) -> dict:
        if not clean(order_ref):
            return error("An order reference is required.", field="order_ref")
        changes: dict[str, str] = {}
        if clean(delivery_date):
            day, err = self._check_date(delivery_date, "delivery_date")
            if err:
                return err
            changes["delivery_date"] = day
        if clean(delivery_address):
            changes["delivery_address"] = clean(delivery_address)
        if clean(gift_message):
            changes["gift_message"] = clean(gift_message)
        if not changes:
            return error("Nothing to update: give a new delivery date, delivery address or gift message.",
                         field="delivery_date")
        with self.db.connect() as conn:
            order = self._get(conn, order_ref)
            if not order:
                return error(f"No order found with reference {order_ref.upper()}.", field="order_ref")
            if order["status"] == "cancelled":
                return error(f"Order {order['order_ref']} is cancelled and can't be changed.")
            assignments = ", ".join(f"{k} = ?" for k in changes)
            conn.execute(f"UPDATE orders SET {assignments}, status = 'updated' WHERE id = ?",
                         [*changes.values(), order["id"]])
            updated = self._get(conn, order["order_ref"])
        return {"ok": True, "order": updated, "changed": sorted(changes),
                "message": f"Order {updated['order_ref']} updated."}

    def cancel_order(self, order_ref: str | None = None) -> dict:
        if not clean(order_ref):
            return error("An order reference is required.", field="order_ref")
        with self.db.connect() as conn:
            order = self._get(conn, order_ref)
            if not order:
                return error(f"No order found with reference {order_ref.upper()}.", field="order_ref")
            if order["status"] == "cancelled":
                return error(f"Order {order['order_ref']} is already cancelled.")
            conn.execute("UPDATE orders SET status = 'cancelled' WHERE id = ?", (order["id"],))
            updated = self._get(conn, order["order_ref"])
        return {"ok": True, "order": updated, "message": f"Order {updated['order_ref']} has been cancelled."}
