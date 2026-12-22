from __future__ import annotations

import logging

from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from agent import factory
from agent.state import ConversationState

from .models import ChatSession
from .serializers import ChatRequestSerializer
from .services import SessionBusy, public_state, session_lease

logger = logging.getLogger(__name__)


@api_view(["POST"])
def chat(request):
    """Run one agent turn: {session_id?, message} -> reply + trace + state."""
    req = ChatRequestSerializer(data=request.data)
    req.is_valid(raise_exception=True)
    session_id = req.validated_data.get("session_id")
    if session_id:
        session = get_object_or_404(ChatSession, pk=session_id)
    else:
        session = ChatSession.objects.create()

    try:
        with session_lease(session):
            session.refresh_from_db()
            state = ConversationState.from_dict(str(session.pk), session.state)
            result = factory.get_agent().run_turn(state, req.validated_data["message"])

            now = timezone.now().isoformat()
            if result.error is None or result.error["code"] != "guardrail_violation":
                session.transcript.append({"role": "user", "text": req.validated_data["message"],
                                           "at": now})
            session.transcript.append({"role": "assistant", "text": result.reply, "at": now,
                                       "error": result.error is not None})
            session.state = state.to_dict()
            session.save(update_fields=["state", "transcript", "updated_at"])
    except SessionBusy:
        return Response({"error": {"code": "session_busy",
                                   "detail": "Still working on your previous message."}},
                        status=status.HTTP_409_CONFLICT)

    body = {"session_id": str(session.pk), "reply": result.reply, "steps": result.steps,
            "stop_reason": result.stop_reason, "error": result.error, "usage": result.usage,
            **public_state(state)}
    if result.error and result.error["code"] == "llm_unavailable":
        return Response(body, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    if result.error and result.error["code"] == "guardrail_violation":
        return Response(body, status=status.HTTP_422_UNPROCESSABLE_ENTITY)
    return Response(body)


@api_view(["GET"])
def session_detail(request, session_id):
    session = get_object_or_404(ChatSession, pk=session_id)
    state = ConversationState.from_dict(str(session.pk), session.state)
    return Response({"session_id": str(session.pk), "transcript": session.transcript,
                     **public_state(state)})
