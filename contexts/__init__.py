from . import clinic, flower_shop
from .base import BookingContext

# Menu order for the console. Add a new context module here to offer it.
AVAILABLE = {
    "1": ("Clinic appointment", clinic.build),
    "2": ("Flower shop order", flower_shop.build),
}

__all__ = ["AVAILABLE", "BookingContext"]
