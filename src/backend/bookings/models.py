"""Data model for the two mock booking providers.

* Clinic:  Clinic -> Doctor -> Appointment
* Florist: Product / WorkshopClass -> ClassSession, Order -> OrderItem

Bookings follow a two-phase *hold -> confirm* protocol, like most real
reservation APIs: a hold reserves capacity for a few minutes, and only a
confirmed booking is final. The agent uses the hold to present a summary and
get the user's explicit go-ahead before committing.
"""
from __future__ import annotations

from django.db import models


class BookingStatus(models.TextChoices):
    HELD = "held", "Held (awaiting confirmation)"
    CONFIRMED = "confirmed", "Confirmed"
    CANCELLED = "cancelled", "Cancelled"
    EXPIRED = "expired", "Expired"


# ---- Clinic ---------------------------------------------------------------------
class Clinic(models.Model):
    name = models.CharField(max_length=120)
    city = models.CharField(max_length=80)
    address = models.CharField(max_length=200)
    phone = models.CharField(max_length=30)

    def __str__(self) -> str:
        return self.name


class Doctor(models.Model):
    clinic = models.ForeignKey(Clinic, on_delete=models.CASCADE, related_name="doctors")
    name = models.CharField(max_length=120)
    specialty = models.CharField(max_length=80, db_index=True)
    # Comma separated ISO weekdays (1=Mon .. 7=Sun) the doctor works.
    working_days = models.CharField(max_length=20, default="1,2,3,4,5")
    day_start_hour = models.PositiveSmallIntegerField(default=9)
    day_end_hour = models.PositiveSmallIntegerField(default=17)
    slot_minutes = models.PositiveSmallIntegerField(default=30)
    consultation_fee = models.DecimalField(max_digits=8, decimal_places=2, default=0)

    def working_weekdays(self) -> set[int]:
        return {int(d) for d in self.working_days.split(",") if d.strip()}

    def __str__(self) -> str:
        return f"{self.name} ({self.specialty})"


class Appointment(models.Model):
    reference = models.CharField(max_length=20, unique=True)
    doctor = models.ForeignKey(Doctor, on_delete=models.PROTECT, related_name="appointments")
    start_time = models.DateTimeField(db_index=True)
    end_time = models.DateTimeField()
    patient_name = models.CharField(max_length=120)
    patient_phone = models.CharField(max_length=30)
    patient_email = models.EmailField(blank=True)
    reason = models.CharField(max_length=300)
    status = models.CharField(max_length=12, choices=BookingStatus.choices,
                              default=BookingStatus.HELD, db_index=True)
    hold_expires_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    confirmed_at = models.DateTimeField(null=True, blank=True)

    def __str__(self) -> str:
        return f"{self.reference} {self.doctor} @ {self.start_time:%Y-%m-%d %H:%M}"


# ---- Florist ---------------------------------------------------------------------
class Product(models.Model):
    class Category(models.TextChoices):
        BOUQUET = "bouquet"
        ARRANGEMENT = "arrangement"
        PLANT = "plant"

    sku = models.CharField(max_length=30, unique=True)
    name = models.CharField(max_length=120)
    category = models.CharField(max_length=20, choices=Category.choices)
    description = models.CharField(max_length=300, blank=True)
    price = models.DecimalField(max_digits=8, decimal_places=2)
    stock = models.PositiveIntegerField(default=0)
    active = models.BooleanField(default=True)

    def __str__(self) -> str:
        return self.name


class WorkshopClass(models.Model):
    name = models.CharField(max_length=120)
    description = models.CharField(max_length=300, blank=True)
    price_per_seat = models.DecimalField(max_digits=8, decimal_places=2)
    duration_minutes = models.PositiveSmallIntegerField(default=120)

    def __str__(self) -> str:
        return self.name


class ClassSession(models.Model):
    workshop = models.ForeignKey(WorkshopClass, on_delete=models.CASCADE, related_name="sessions")
    starts_at = models.DateTimeField(db_index=True)
    capacity = models.PositiveSmallIntegerField(default=8)

    def __str__(self) -> str:
        return f"{self.workshop} @ {self.starts_at:%Y-%m-%d %H:%M}"


class Order(models.Model):
    class OrderType(models.TextChoices):
        PRODUCT = "product"
        CLASS = "class"

    class Fulfillment(models.TextChoices):
        DELIVERY = "delivery"
        PICKUP = "pickup"

    reference = models.CharField(max_length=20, unique=True)
    order_type = models.CharField(max_length=10, choices=OrderType.choices)
    status = models.CharField(max_length=12, choices=BookingStatus.choices,
                              default=BookingStatus.HELD, db_index=True)
    customer_name = models.CharField(max_length=120)
    customer_phone = models.CharField(max_length=30)
    customer_email = models.EmailField(blank=True)
    # product orders
    fulfillment = models.CharField(max_length=10, choices=Fulfillment.choices, blank=True)
    delivery_address = models.CharField(max_length=250, blank=True)
    fulfillment_date = models.DateField(null=True, blank=True)
    card_message = models.CharField(max_length=250, blank=True)
    # class bookings
    session = models.ForeignKey(ClassSession, on_delete=models.PROTECT, null=True, blank=True,
                                related_name="orders")
    seats = models.PositiveSmallIntegerField(default=0)

    total = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    hold_expires_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    confirmed_at = models.DateTimeField(null=True, blank=True)

    def __str__(self) -> str:
        return f"{self.reference} ({self.order_type}, {self.status})"


class OrderItem(models.Model):
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    product = models.ForeignKey(Product, on_delete=models.PROTECT)
    quantity = models.PositiveIntegerField()
    unit_price = models.DecimalField(max_digits=8, decimal_places=2)
