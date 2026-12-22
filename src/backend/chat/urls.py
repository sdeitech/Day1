from django.urls import path

from . import views

urlpatterns = [
    path("", views.chat, name="chat"),
    path("sessions/<uuid:session_id>/", views.session_detail, name="chat-session"),
]
