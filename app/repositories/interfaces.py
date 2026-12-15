"""Abstract repository interfaces so mock stores can be swapped for real APIs/DBs later."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any


class ClinicRepository(ABC):
    """Contract for clinic doctor, slot, and appointment data access."""

    @abstractmethod
    def find_doctors(self, specialization: str) -> list[dict[str, Any]]: ...

    @abstractmethod
    def check_doctor_availability(self, doctor_id: str, date_str: str) -> dict[str, Any]: ...

    @abstractmethod
    def get_available_slots(self, doctor_id: str, date_str: str, time_preference: str | None = None) -> list[str]: ...

    @abstractmethod
    def book_appointment(
        self,
        *,
        user_id: str,
        patient_name: str,
        contact: str,
        doctor_id: str,
        date_str: str,
        slot: str,
        appointment_type: str,
        idempotency_key: str,
    ) -> dict[str, Any]: ...

    @abstractmethod
    def get_appointment(self, appointment_id: str) -> dict[str, Any] | None: ...

    @abstractmethod
    def find_appointment_by_idempotency(self, idempotency_key: str) -> dict[str, Any] | None: ...

    @abstractmethod
    def cancel_appointment(self, appointment_id: str, user_id: str) -> dict[str, Any]: ...

    @abstractmethod
    def reschedule_appointment(self, appointment_id: str, user_id: str, new_date: str, new_slot: str) -> dict[str, Any]: ...


class FloristRepository(ABC):
    """Contract for florist catalog, inventory, delivery, and order data access."""

    @abstractmethod
    def search_flowers(self, query: str) -> list[dict[str, Any]]: ...

    @abstractmethod
    def get_product_details(self, product_id: str) -> dict[str, Any] | None: ...

    @abstractmethod
    def check_inventory(self, product_id: str, quantity: int) -> dict[str, Any]: ...

    @abstractmethod
    def check_delivery_availability(self, location: str, delivery_date: str) -> dict[str, Any]: ...

    @abstractmethod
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
    ) -> dict[str, Any]: ...

    @abstractmethod
    def get_order(self, order_id: str) -> dict[str, Any] | None: ...

    @abstractmethod
    def find_order_by_idempotency(self, idempotency_key: str) -> dict[str, Any] | None: ...

    @abstractmethod
    def cancel_order(self, order_id: str, user_id: str) -> dict[str, Any]: ...
