"""Development-only authentication: a display name becomes a signed token."""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.agent.llm import active_provider
from app.db import get_db
from app.deps import get_current_user
from app.models import User
from app.schemas import LoginRequest, LoginResponse, UserOut
from app.security import issue_token

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=LoginResponse, status_code=status.HTTP_200_OK,
             summary="Log in (or register) with any display name")
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> LoginResponse:
    """DEV ONLY: no password. Creates the user on first use."""
    user = db.query(User).filter(User.display_name == payload.display_name).one_or_none()
    if user is None:
        user = User(display_name=payload.display_name)
        db.add(user)
        try:
            db.commit()
        except IntegrityError:  # concurrent first login with the same name
            db.rollback()
            user = db.query(User).filter(User.display_name == payload.display_name).one()
        else:
            db.refresh(user)
    logger.info("Login for user_id=%s", user.id)
    return LoginResponse(
        token=issue_token(user.id, user.display_name),
        user=UserOut.model_validate(user),
        ai_mode=active_provider() or "offline",
    )


@router.get("/me", response_model=UserOut, summary="Current user")
def me(user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(user)
