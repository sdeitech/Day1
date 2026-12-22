from django.urls import path

from . import views

urlpatterns = [
    path("health/", views.health, name="health"),
    path("clinics/", views.clinics, name="clinics"),
    path("doctors/<int:doctor_id>/availability/", views.doctor_availability,
         name="doctor-availability"),
    path("florist/catalog/", views.florist_catalog, name="florist-catalog"),
    path("bookings/<str:reference>/", views.booking_detail, name="booking-detail"),
]
