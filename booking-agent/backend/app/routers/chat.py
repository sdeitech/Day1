"""Chat endpoint - the conversational surface of the booking agent."""
from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.deps import get_current_user
from app.models import Conversation, Message, User
from app.schemas import ChatRequest, ChatResponse, MessageOut
from app.services import chat_service

router = APIRouter(prefix="/api/chat", tags=["chat"])


@router.post("", response_model=ChatResponse, summary="Send a message to the booking agent")
def send_message(
    payload: ChatRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> ChatResponse:
    """Run one conversational turn.

    This endpoint can produce a confirmation card but never creates a confirmed
    booking - typing "yes" or "confirm" will not place anything.
    """
    conversation = chat_service.get_or_create_conversation(db, user, payload.conversation_id)
    return chat_service.run_turn(db, user, conversation, payload.message)


@router.get("/{conversation_id}/messages", response_model=list[MessageOut],
            summary="Message history for a conversation")
def history(
    conversation_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[MessageOut]:
    convo = db.execute(
        select(Conversation).where(
            Conversation.id == conversation_id, Conversation.user_id == user.id
        )
    ).scalar_one_or_none()
    if convo is None:
        return []
    rows = db.execute(
        select(Message).where(Message.conversation_id == convo.id).order_by(Message.id)
    ).scalars().all()
    return [MessageOut.model_validate(m) for m in rows]
