"""Mock florist provider API: product orders and flower-workshop class bookings."""
from __future__ import annotations

from datetime import date, time, timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import F, Q, Sum
from django.utils import timezone

from utils.errors import BusinessRuleError, NotFoundError

from ..models import BookingStatus, ClassSession, Order, OrderItem, Product, WorkshopClass
from .common import (hold_expiry, iso_local, money, new_reference, validate_booking_window)
from .faults import faults

DELIVERY_FEE = Decimal("150.00")
SAME_DAY_CUTOFF = time(hour=14)
MAX_ITEM_QTY = 20
MAX_SEATS_PER_BOOKING = 6


def _active_hold_q(prefix: str = "") -> Q:
    return (Q(**{f"{prefix}status": BookingStatus.HELD,
                 f"{prefix}hold_expires_at__gte": timezone.now()}))


def expire_stale_holds() -> None:
    Order.objects.filter(status=BookingStatus.HELD,
                         hold_expires_at__lt=timezone.now()).update(status=BookingStatus.EXPIRED)


# ---- availability helpers -------------------------------------------------------------
def _held_quantity(product: Product) -> int:
    agg = OrderItem.objects.filter(product=product).filter(_active_hold_q("order__")).aggregate(
        n=Sum("quantity"))
    return agg["n"] or 0


def _available_stock(product: Product) -> int:
    return max(0, product.stock - _held_quantity(product))


def _seats_left(session: ClassSession) -> int:
    agg = session.orders.filter(
        Q(status=BookingStatus.CONFIRMED) | _active_hold_q()).aggregate(n=Sum("seats"))
    return max(0, session.capacity - (agg["n"] or 0))


# ---- serializers -------------------------------------------------------------------------
def product_to_dict(p: Product) -> dict:
    available = _available_stock(p)
    return {"product_id": p.id, "sku": p.sku, "name": p.name, "category": p.category,
            "description": p.description, "price": money(p.price),
            "available_quantity": available, "in_stock": available > 0}


def session_to_dict(s: ClassSession) -> dict:
    return {"session_id": s.id, "class_id": s.workshop_id, "class_name": s.workshop.name,
            "starts_at": iso_local(s.starts_at), "seats_left": _seats_left(s),
            "capacity": s.capacity}


def class_to_dict(w: WorkshopClass, *, include_sessions: bool = True) -> dict:
    data = {"class_id": w.id, "name": w.name, "description": w.description,
            "price_per_seat": money(w.price_per_seat), "duration_minutes": w.duration_minutes}
    if include_sessions:
        data["upcoming_sessions"] = [session_to_dict(s) for s in _upcoming_sessions(w)]
    return data


def order_to_dict(o: Order) -> dict:
    data = {
        "reference": o.reference,
        "type": "florist_order" if o.order_type == Order.OrderType.PRODUCT else "class_booking",
        "status": o.status,
        "customer_name": o.customer_name,
        "customer_phone": o.customer_phone,
        "customer_email": o.customer_email,
        "total": money(o.total),
        "hold_expires_at": iso_local(o.hold_expires_at) if o.status == BookingStatus.HELD else None,
    }
    if o.order_type == Order.OrderType.PRODUCT:
        data.update(
            items=[{"product_id": i.product_id, "name": i.product.name, "quantity": i.quantity,
                    "unit_price": money(i.unit_price)} for i in o.items.select_related("product")],
            fulfillment=o.fulfillment,
            delivery_address=o.delivery_address or None,
            fulfillment_date=o.fulfillment_date.isoformat() if o.fulfillment_date else None,
            card_message=o.card_message or None,
            delivery_fee=money(DELIVERY_FEE if o.fulfillment == Order.Fulfillment.DELIVERY
                               else Decimal("0")),
        )
    else:
        data.update(class_name=o.session.workshop.name, session_id=o.session_id,
                    starts_at=iso_local(o.session.starts_at), seats=o.seats)
    return data


def _upcoming_sessions(w: WorkshopClass):
    return w.sessions.filter(starts_at__gt=timezone.now()).order_by("starts_at")


# ---- public API -----------------------------------------------------------------------------
def search_catalog(kind: str, query: str | None = None) -> list[dict]:
    faults.check("search_catalog")
    expire_stale_holds()
    terms = [t for t in (query or "").lower().split() if len(t) > 2]

    def matches(*fields: str) -> bool:
        haystack = " ".join(fields).lower()
        return not terms or any(t.rstrip("s") in haystack for t in terms)

    if kind == "product":
        return [product_to_dict(p) for p in Product.objects.filter(active=True).order_by("id")
                if matches(p.name, p.category, p.description, p.sku)]
    if kind == "class":
        return [class_to_dict(w) for w in WorkshopClass.objects.order_by("id")
                if matches(w.name, w.description)]
    raise BusinessRuleError(f"Unknown catalog kind '{kind}'. Use 'product' or 'class'.")


def get_class_sessions(class_id: int) -> dict:
    faults.check("get_class_sessions")
    expire_stale_holds()
    try:
        workshop = WorkshopClass.objects.get(pk=class_id)
    except WorkshopClass.DoesNotExist:
        raise NotFoundError(f"No class with id {class_id}. Use search_florist_catalog with "
                            "kind='class' to find valid ids.") from None
    return class_to_dict(workshop)


def _validate_fulfillment_date(day: date) -> None:
    validate_booking_window(day, what="Delivery/pickup")
    now_local = timezone.localtime()
    if day == now_local.date() and now_local.time() >= SAME_DAY_CUTOFF:
        raise BusinessRuleError(
            f"Same-day orders close at {SAME_DAY_CUTOFF:%H:%M}; the earliest date is "
            f"{(now_local.date() + timedelta(days=1)).isoformat()}.")


@transaction.atomic
def hold_product_order(*, items: list[dict], customer_name: str, customer_phone: str,
                       fulfillment: str, fulfillment_date: date, delivery_address: str = "",
                       card_message: str = "", customer_email: str = "") -> dict:
    faults.check("hold_product_order")
    expire_stale_holds()
    if not items:
        raise BusinessRuleError("An order needs at least one item.")
    if fulfillment not in Order.Fulfillment.values:
        raise BusinessRuleError("Fulfillment must be 'delivery' or 'pickup'.")
    if fulfillment == Order.Fulfillment.DELIVERY and not delivery_address.strip():
        raise BusinessRuleError("A delivery address is required for delivery orders.")
    _validate_fulfillment_date(fulfillment_date)

    merged: dict[int, int] = {}
    for item in items:
        merged[item["product_id"]] = merged.get(item["product_id"], 0) + item["quantity"]

    lines = []
    for product_id, qty in merged.items():
        product = Product.objects.select_for_update().filter(pk=product_id, active=True).first()
        if product is None:
            raise NotFoundError(f"No product with id {product_id}.")
        if not 1 <= qty <= MAX_ITEM_QTY:
            raise BusinessRuleError(f"Quantity for {product.name} must be 1-{MAX_ITEM_QTY}.")
        available = _available_stock(product)
        if qty > available:
            raise BusinessRuleError(
                f"Only {available} x {product.name} available (requested {qty}).",
                details={"product_id": product.id, "available_quantity": available})
        lines.append((product, qty))

    subtotal = sum((p.price * q for p, q in lines), Decimal("0"))
    fee = DELIVERY_FEE if fulfillment == Order.Fulfillment.DELIVERY else Decimal("0")
    order = Order.objects.create(
        reference=new_reference("FLR"), order_type=Order.OrderType.PRODUCT,
        customer_name=customer_name, customer_phone=customer_phone,
        customer_email=customer_email, fulfillment=fulfillment,
        delivery_address=delivery_address.strip(), fulfillment_date=fulfillment_date,
        card_message=card_message.strip(), total=subtotal + fee, hold_expires_at=hold_expiry())
    OrderItem.objects.bulk_create([OrderItem(order=order, product=p, quantity=q, unit_price=p.price)
                                   for p, q in lines])
    return order_to_dict(order)


@transaction.atomic
def hold_class_booking(*, session_id: int, seats: int, customer_name: str, customer_phone: str,
                       customer_email: str = "") -> dict:
    faults.check("hold_class_booking")
    expire_stale_holds()
    session = (ClassSession.objects.select_for_update().select_related("workshop")
               .filter(pk=session_id).first())
    if session is None:
        raise NotFoundError(f"No class session with id {session_id}.")
    if session.starts_at <= timezone.now():
        raise BusinessRuleError("That class session has already started or finished.")
    if not 1 <= seats <= MAX_SEATS_PER_BOOKING:
        raise BusinessRuleError(f"Seats per booking must be 1-{MAX_SEATS_PER_BOOKING}.")
    left = _seats_left(session)
    if seats > left:
        others = [session_to_dict(s) for s in _upcoming_sessions(session.workshop)
                  if s.pk != session.pk and _seats_left(s) >= seats]
        raise BusinessRuleError(
            f"Only {left} seat(s) left in this session (requested {seats}).",
            details={"seats_left": left, "alternative_sessions": others})
    order = Order.objects.create(
        reference=new_reference("CLS"), order_type=Order.OrderType.CLASS,
        customer_name=customer_name, customer_phone=customer_phone,
        customer_email=customer_email, session=session, seats=seats,
        total=session.workshop.price_per_seat * seats, hold_expires_at=hold_expiry())
    return order_to_dict(order)


def _get_order_row(reference: str, *, lock: bool = False) -> Order:
    qs = Order.objects.select_related("session__workshop")
    if lock:
        qs = qs.select_for_update()
    try:
        return qs.get(reference=reference.strip().upper())
    except Order.DoesNotExist:
        raise NotFoundError(f"No order with reference {reference}.") from None


@transaction.atomic
def confirm_order(reference: str) -> dict:
    faults.check("confirm_order")
    order = _get_order_row(reference, lock=True)
    if order.status == BookingStatus.CONFIRMED:
        return order_to_dict(order)  # idempotent
    if order.status != BookingStatus.HELD:
        raise BusinessRuleError(f"Order {order.reference} is {order.status}; it cannot be "
                                "confirmed. Prepare a new order.")
    if order.hold_expires_at and order.hold_expires_at < timezone.now():
        order.status = BookingStatus.EXPIRED
        order.save(update_fields=["status"])
        raise BusinessRuleError(f"The hold on {order.reference} expired before confirmation. "
                                "Check availability again and prepare a new order.")
    if order.order_type == Order.OrderType.PRODUCT:
        for item in order.items.select_related("product"):
            product = Product.objects.select_for_update().get(pk=item.product_id)
            if product.stock < item.quantity:  # stock changed outside the hold system
                raise BusinessRuleError(f"{product.name} is no longer in stock.")
            product.stock -= item.quantity
            product.save(update_fields=["stock"])
    order.status = BookingStatus.CONFIRMED
    order.confirmed_at = timezone.now()
    order.hold_expires_at = None
    order.save(update_fields=["status", "confirmed_at", "hold_expires_at"])
    return order_to_dict(order)


@transaction.atomic
def cancel_order(reference: str) -> dict:
    faults.check("cancel_order")
    order = _get_order_row(reference, lock=True)
    if order.status == BookingStatus.CONFIRMED and order.order_type == Order.OrderType.PRODUCT:
        for item in order.items.all():
            Product.objects.filter(pk=item.product_id).update(stock=F("stock") + item.quantity)
    if order.status in (BookingStatus.HELD, BookingStatus.CONFIRMED):
        order.status = BookingStatus.CANCELLED
        order.save(update_fields=["status"])
    return order_to_dict(order)


def get_order(reference: str) -> dict:
    faults.check("get_order")
    return order_to_dict(_get_order_row(reference))
