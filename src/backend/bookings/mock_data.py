"""Seed data for the mock providers. Used by a data migration and by the
``seed_mock_data`` management command (idempotent)."""
from __future__ import annotations

from datetime import datetime, time, timedelta
from decimal import Decimal

from django.utils import timezone

CLINICS = [
    {
        "name": "CityCare Family Clinic", "city": "Pune",
        "address": "12 MG Road, Camp, Pune", "phone": "+91 20 4000 1000",
        "doctors": [
            {"name": "Dr. Ananya Rao", "specialty": "General Physician",
             "working_days": "1,2,3,4,5", "day_start_hour": 9, "day_end_hour": 17, "fee": "500"},
            {"name": "Dr. Vikram Shah", "specialty": "Dermatologist",
             "working_days": "1,3,5", "day_start_hour": 10, "day_end_hour": 16, "fee": "900"},
        ],
    },
    {
        "name": "Sunrise Health Centre", "city": "Mumbai",
        "address": "88 Linking Road, Bandra West, Mumbai", "phone": "+91 22 4000 2000",
        "doctors": [
            {"name": "Dr. Meera Iyer", "specialty": "Pediatrician",
             "working_days": "1,2,3,4,5,6", "day_start_hour": 9, "day_end_hour": 13, "fee": "700"},
            {"name": "Dr. Rohan Kulkarni", "specialty": "Dentist",
             "working_days": "2,4,6", "day_start_hour": 11, "day_end_hour": 19, "fee": "600"},
            {"name": "Dr. Sara Thomas", "specialty": "General Physician",
             "working_days": "1,2,3,4,5", "day_start_hour": 14, "day_end_hour": 20, "fee": "550"},
        ],
    },
]

PRODUCTS = [
    {"sku": "BQ-ROSE-12", "name": "Classic Red Roses (12 stems)", "category": "bouquet",
     "description": "A dozen long-stem red roses with eucalyptus.", "price": "1499", "stock": 25},
    {"sku": "BQ-TULIP-10", "name": "Spring Tulip Bunch (10 stems)", "category": "bouquet",
     "description": "Mixed pastel tulips, seasonal.", "price": "1199", "stock": 12},
    {"sku": "BQ-SUN-6", "name": "Sunflower Smile (6 stems)", "category": "bouquet",
     "description": "Bright sunflowers wrapped in kraft paper.", "price": "899", "stock": 3},
    {"sku": "AR-ORCH-1", "name": "White Orchid Arrangement", "category": "arrangement",
     "description": "Phalaenopsis orchid in a ceramic pot.", "price": "2499", "stock": 6},
    {"sku": "AR-LILY-BOX", "name": "Lily & Rose Gift Box", "category": "arrangement",
     "description": "Oriental lilies and roses in a keepsake box.", "price": "1999", "stock": 0},
    {"sku": "PL-MONST-M", "name": "Monstera Deliciosa (medium)", "category": "plant",
     "description": "Easy-care indoor plant, 60cm.", "price": "1299", "stock": 9},
]

WORKSHOPS = [
    {"name": "Beginner Bouquet Workshop",
     "description": "Learn spiral hand-tied bouquets. All materials included.",
     "price_per_seat": "2200", "duration_minutes": 120,
     # (days from today, hour, capacity)
     "sessions": [(3, 11, 8), (10, 11, 8), (17, 15, 8)]},
    {"name": "Ikebana Fundamentals",
     "description": "Japanese flower arrangement basics with a visiting instructor.",
     "price_per_seat": "3000", "duration_minutes": 150,
     "sessions": [(5, 16, 6), (12, 16, 6)]},
    {"name": "Terrarium Building",
     "description": "Build and take home a closed glass terrarium.",
     "price_per_seat": "1800", "duration_minutes": 90,
     "sessions": [(2, 18, 2), (9, 18, 10)]},
]


def seed(models) -> None:
    """Insert seed rows. ``models`` maps model name -> model class (works with
    both real models and historical migration models)."""
    Clinic, Doctor = models["Clinic"], models["Doctor"]
    Product, WorkshopClass, ClassSession = (
        models["Product"], models["WorkshopClass"], models["ClassSession"])

    if not Clinic.objects.exists():
        for c in CLINICS:
            clinic = Clinic.objects.create(
                name=c["name"], city=c["city"], address=c["address"], phone=c["phone"])
            for d in c["doctors"]:
                Doctor.objects.create(
                    clinic=clinic, name=d["name"], specialty=d["specialty"],
                    working_days=d["working_days"], day_start_hour=d["day_start_hour"],
                    day_end_hour=d["day_end_hour"], slot_minutes=30,
                    consultation_fee=Decimal(d["fee"]))

    if not Product.objects.exists():
        for p in PRODUCTS:
            Product.objects.create(
                sku=p["sku"], name=p["name"], category=p["category"],
                description=p["description"], price=Decimal(p["price"]), stock=p["stock"])

    if not WorkshopClass.objects.exists():
        tz = timezone.get_current_timezone()
        today = timezone.localdate()
        for w in WORKSHOPS:
            workshop = WorkshopClass.objects.create(
                name=w["name"], description=w["description"],
                price_per_seat=Decimal(w["price_per_seat"]),
                duration_minutes=w["duration_minutes"])
            for days, hour, capacity in w["sessions"]:
                day = today + timedelta(days=days)
                starts = datetime.combine(day, time(hour=hour)).replace(tzinfo=tz)
                ClassSession.objects.create(workshop=workshop, starts_at=starts, capacity=capacity)
