"""Web UI for the booking agent.

    python server.py        # then open http://127.0.0.1:8050
"""
import asyncio
import logging
import os
import uuid
from collections import OrderedDict
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv

load_dotenv()

import uvicorn  # noqa: E402
from agents import Runner, SQLiteSession  # noqa: E402
from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.responses import FileResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from pydantic import BaseModel, Field  # noqa: E402

from booking_agent.agent_setup import build_agent  # noqa: E402
from booking_agent.db import get_conn  # noqa: E402

WEB_DIR = Path(__file__).resolve().parent / "web"
MAX_CHATS = 200
log = logging.getLogger("booking_agent.web")

app = FastAPI(title="Booking agent")


class Chat:
    """One browser conversation: its memory and the agent currently handling it."""

    def __init__(self, runtime: str) -> None:
        self.agent = build_agent(runtime)
        self.session = SQLiteSession(f"web-{uuid.uuid4().hex}")  # in-memory
        self.lock = asyncio.Lock()


chats: "OrderedDict[str, Chat]" = OrderedDict()


class NewChat(BaseModel):
    runtime: Literal["auto", "clinic", "florist"] = "auto"


class Message(BaseModel):
    chat_id: str
    message: str = Field(min_length=1, max_length=2000)


@app.get("/api/config")
def config() -> dict:
    runtime = os.getenv("APP_RUNTIME", "auto").lower()
    return {"runtime": runtime if runtime in {"auto", "clinic", "florist"} else "auto"}


@app.get("/api/catalog")
def catalog() -> dict:
    conn = get_conn()
    try:
        doctors = conn.execute("SELECT * FROM doctors ORDER BY id").fetchall()
        products = conn.execute("SELECT * FROM products ORDER BY id").fetchall()
        return {"doctors": [dict(r) for r in doctors], "products": [dict(r) for r in products]}
    finally:
        conn.close()


@app.post("/api/chats")
async def new_chat(body: NewChat) -> dict:
    chat_id = uuid.uuid4().hex
    chats[chat_id] = Chat(body.runtime)
    while len(chats) > MAX_CHATS:
        chats.popitem(last=False)
    return {"chat_id": chat_id}


@app.post("/api/messages")
async def send_message(body: Message) -> dict:
    chat = chats.get(body.chat_id)
    if chat is None:
        raise HTTPException(404, "This chat has expired. Start a new chat to continue.")
    chats.move_to_end(body.chat_id)
    async with chat.lock:
        try:
            result = await Runner.run(chat.agent, body.message, session=chat.session)
        except Exception as exc:
            log.exception("Agent run failed")
            if getattr(exc, "status_code", None) == 429:
                raise HTTPException(429, "The AI model's usage limit was reached. Wait a minute, then retry.")
            raise HTTPException(502, "The assistant couldn't reply. Check the server terminal for details, then retry.")
        # After a handoff, keep talking to the specialist that took over.
        chat.agent = result.last_agent
        return {"agent": chat.agent.name, "reply": str(result.final_output)}


@app.get("/")
def index() -> FileResponse:
    return FileResponse(WEB_DIR / "index.html")


app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("PORT", "8050")))
