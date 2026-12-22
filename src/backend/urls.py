from django.urls import include, path

urlpatterns = [
    path("api/", include("backend.bookings.urls")),
    path("api/chat/", include("backend.chat.urls")),
]
