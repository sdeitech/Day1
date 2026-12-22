"""Read-only REST endpoints over the mock provider APIs.

These are the same services the agent's tools call, exposed so the React
frontend (or any client) can browse real-time availability directly.
"""
from __future__ import annotations

from rest_framework.decorators import api_view
from rest_framework.response import Response

from utils.errors import NotFoundError

from .serializers import AvailabilityQuerySerializer, CatalogQuerySerializer, ClinicSearchQuerySerializer
from .services import clinic_service, florist_service


@api_view(["GET"])
def health(request):
    return Response({"status": "ok"})


@api_view(["GET"])
def clinics(request):
    q = ClinicSearchQuerySerializer(data=request.query_params)
    q.is_valid(raise_exception=True)
    return Response({
        "clinics": clinic_service.search_clinics(q.validated_data.get("specialty"),
                                                 q.validated_data.get("city")),
        "specialties": clinic_service.list_specialties(),
    })


@api_view(["GET"])
def doctor_availability(request, doctor_id: int):
    q = AvailabilityQuerySerializer(data=request.query_params)
    q.is_valid(raise_exception=True)
    return Response(clinic_service.get_available_slots(doctor_id, q.validated_data["date"]))


@api_view(["GET"])
def florist_catalog(request):
    q = CatalogQuerySerializer(data=request.query_params)
    q.is_valid(raise_exception=True)
    return Response({"items": florist_service.search_catalog(q.validated_data["kind"],
                                                             q.validated_data.get("q"))})


_PII_FIELDS = ("patient_phone", "patient_email", "customer_phone", "customer_email",
               "delivery_address")


def _redact(booking: dict) -> dict:
    """Public lookups never expose contact details or addresses."""
    return {k: ("***" if k in _PII_FIELDS and v else v) for k, v in booking.items()}


@api_view(["GET"])
def booking_detail(request, reference: str):
    ref = reference.strip().upper()
    if ref.startswith("APT-"):
        return Response(_redact(clinic_service.get_appointment(ref)))
    if ref.startswith(("FLR-", "CLS-")):
        return Response(_redact(florist_service.get_order(ref)))
    raise NotFoundError(f"Unknown booking reference format: {reference}")
