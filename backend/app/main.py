import logging
import uuid
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from langchain_core.messages import AIMessage, HumanMessage
from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.types import Command
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, Field

from .agent.graph import build_graph
from .config import get_settings
from .seed import init_db

log = logging.getLogger("clinic")

WELCOME = "Hi! I'm the clinic's booking assistant. Tell me what health issue you're facing and I'll find the right doctor for you."


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    pool = ConnectionPool(
        get_settings().database_url,
        max_size=10,
        kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row},
        open=True,
    )
    checkpointer = PostgresSaver(pool)
    checkpointer.setup()
    app.state.graph = build_graph(checkpointer)
    try:
        yield
    finally:
        pool.close()


app = FastAPI(title="Clinic Appointment Agent", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in get_settings().cors_origins.split(",") if o.strip()],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------- schemas ----------------

class MessageIn(BaseModel):
    thread_id: str | None = None
    message: str = Field(min_length=1, max_length=1000)


class ResumeIn(BaseModel):
    thread_id: str
    value: dict[str, Any]


class ChatMessage(BaseModel):
    role: str  # "user" | "assistant"
    content: str


class ChatView(BaseModel):
    thread_id: str
    messages: list[ChatMessage]
    pending: dict[str, Any] | None = None  # UI widget to show (doctor checkboxes, slots, form)
    appointment: dict[str, Any] | None = None


# ---------------- helpers ----------------

def _config(thread_id: str) -> dict:
    return {"configurable": {"thread_id": thread_id}}


def _view(thread_id: str) -> ChatView:
    snapshot = app.state.graph.get_state(_config(thread_id))
    values = snapshot.values or {}
    messages = [ChatMessage(role="assistant", content=WELCOME)]
    for m in values.get("messages", []):
        if isinstance(m, HumanMessage):
            messages.append(ChatMessage(role="user", content=str(m.content)))
        elif isinstance(m, AIMessage) and m.content:
            messages.append(ChatMessage(role="assistant", content=str(m.content)))
    pending = snapshot.interrupts[0].value if snapshot.interrupts else None
    return ChatView(thread_id=thread_id, messages=messages, pending=pending, appointment=values.get("appointment"))


def _run(thread_id: str, graph_input: Any) -> ChatView:
    try:
        app.state.graph.invoke(graph_input, _config(thread_id))
    except Exception:  # provider-agnostic: any LLM/network error surfaces as 502
        log.exception("Agent run failed")
        raise HTTPException(502, "The assistant is temporarily unavailable. Please try again.")
    return _view(thread_id)


def _has_pending(thread_id: str) -> bool:
    return bool(app.state.graph.get_state(_config(thread_id)).interrupts)


# ---------------- routes ----------------

@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/api/chat/{thread_id}", response_model=ChatView)
def get_chat(thread_id: str) -> ChatView:
    return _view(thread_id)


@app.post("/api/chat/message", response_model=ChatView)
def send_message(body: MessageIn) -> ChatView:
    thread_id = body.thread_id or str(uuid.uuid4())
    if _has_pending(thread_id):
        raise HTTPException(409, "Please complete the current selection first, or start over.")
    return _run(thread_id, {"messages": [HumanMessage(body.message.strip())]})


@app.post("/api/chat/resume", response_model=ChatView)
def resume(body: ResumeIn) -> ChatView:
    if not _has_pending(body.thread_id):
        raise HTTPException(409, "Nothing is waiting for a selection in this chat.")
    return _run(body.thread_id, Command(resume=body.value))
