"""FastAPI backend: chat with the booking agent + list bookings."""
import json
from pathlib import Path
from fastapi import FastAPI
from fastapi.responses import FileResponse
from pydantic import BaseModel
from claude_agent_sdk import AssistantMessage, ClaudeSDKClient, TextBlock
from app import store
from app.agent import build_options

app = FastAPI(title="Multi-Domain Booking Agent")
SESSIONS: dict[str, ClaudeSDKClient] = {}
WEB = Path(__file__).parents[2] / "web" / "index.html"


class Chat(BaseModel):
    session_id: str
    message: str


@app.get("/")
def index():
    return FileResponse(WEB)


@app.post("/api/chat")
async def chat(req: Chat):
    client = SESSIONS.get(req.session_id)
    if client is None:
        client = ClaudeSDKClient(options=build_options())
        await client.connect()
        SESSIONS[req.session_id] = client
    await client.query(req.message)
    parts = []
    async for msg in client.receive_response():
        if isinstance(msg, AssistantMessage):
            parts += [b.text for b in msg.content if isinstance(b, TextBlock)]
    return {"reply": "\n\n".join(parts)}


@app.get("/api/bookings")
def bookings():
    with store.conn() as c:
        rows = c.execute("SELECT id,domain,status,details FROM bookings ORDER BY rowid DESC").fetchall()
    return [{"id": r[0], "domain": r[1], "status": r[2], **json.loads(r[3])} for r in rows]


@app.on_event("shutdown")
async def close():
    for c in SESSIONS.values():
        await c.disconnect()
