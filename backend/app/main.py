"""FastAPI server for the City Health Clinic & Bloom Flower Shop booking chatbot."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.agent import BookingAgent
from app.store import BookingStore

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env", override=True)

app = FastAPI(title="Booking Agent API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:4200", "http://127.0.0.1:4200"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

store = BookingStore()
agent = BookingAgent(store)


class ChatRequest(BaseModel):
    session_id: str = Field(..., min_length=1, max_length=120)
    service: Literal["clinic", "flowers"]
    message: str = Field(..., max_length=2000)


class ChatResponse(BaseModel):
    reply: str
    confirmation_card: dict[str, Any] | None = None
    blocked: bool = False


class ResetRequest(BaseModel):
    session_id: str = Field(..., min_length=1, max_length=120)
    service: Literal["clinic", "flowers"] | None = None


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "groq_configured": agent.is_groq_configured(),
    }


@app.post("/api/chat", response_model=ChatResponse)
async def chat(request: ChatRequest) -> ChatResponse:
    result = await agent.handle_message(
        session_id=request.session_id,
        service=request.service,
        user_message=request.message,
    )
    return ChatResponse(**result)


@app.get("/api/bookings/{session_id}")
async def list_bookings(session_id: str) -> dict[str, Any]:
    return store.get_session_bookings(session_id)


@app.post("/api/reset")
async def reset_chat(request: ResetRequest) -> dict[str, str]:
    agent.reset_session(request.session_id, request.service)
    return {"status": "reset"}
