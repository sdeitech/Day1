from django.core.management.base import BaseCommand

from backend.bookings import models as m
from backend.bookings.mock_data import seed


class Command(BaseCommand):
    help = "Seed mock clinic/florist provider data (idempotent)."

    def handle(self, *args, **options):
        seed({name: getattr(m, name) for name in
              ("Clinic", "Doctor", "Product", "WorkshopClass", "ClassSession")})
        self.stdout.write(self.style.SUCCESS("Mock provider data is seeded."))
