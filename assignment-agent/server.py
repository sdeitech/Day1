"""Small web server that puts a custom chat UI in front of the ADK agent.

Run locally:   uvicorn server:app --port 8080
Run in Docker: docker compose up --build
"""

import logging
from pathlib import Path

from dotenv import load_dotenv

HERE = Path(__file__).parent
# Load the API key before the agent is imported (Docker passes it as env vars instead).
load_dotenv(HERE / "assignment_agent" / ".env")

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.responses import FileResponse  # noqa: E402
from google.adk.runners import InMemoryRunner  # noqa: E402
from google.genai import types  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from assignment_agent.agent import root_agent  # noqa: E402

APP_NAME = "assignment_agent"
USER_ID = "student"

app = FastAPI(title="Assignment Writer")
runner = InMemoryRunner(agent=root_agent, app_name=APP_NAME)


class ChatRequest(BaseModel):
    message: str
    session_id: str | None = None


class ChatResponse(BaseModel):
    session_id: str
    reply: str


@app.get("/")
def home():
    return FileResponse(HERE / "web" / "index.html")


@app.post("/api/chat", response_model=ChatResponse)
async def chat(req: ChatRequest):
    text = req.message.strip()
    if not text:
        raise HTTPException(400, "Message is empty.")

    session = None
    if req.session_id:
        session = await runner.session_service.get_session(
            app_name=APP_NAME, user_id=USER_ID, session_id=req.session_id
        )
    if session is None:
        session = await runner.session_service.create_session(app_name=APP_NAME, user_id=USER_ID)

    message = types.Content(role="user", parts=[types.Part(text=text)])
    reply = ""
    try:
        async for event in runner.run_async(
            user_id=USER_ID, session_id=session.id, new_message=message
        ):
            if event.content and event.content.parts:
                reply += "".join(p.text or "" for p in event.content.parts if not p.thought)
    except Exception as e:  # e.g. Gemini busy (503) or bad API key
        logging.exception("Agent error: %r", e)
        details = f"{e!r} {e.__cause__!r}"
        if "429" in details or "RESOURCE_EXHAUSTED" in details:
            msg = ("Gemini usage limit reached for this API key. Wait a while, or set "
                   "GEMINI_MODEL to another model (e.g. gemini-3.5-flash-lite) in .env.")
        else:
            msg = "The AI model is busy or unavailable right now. Please try again."
        raise HTTPException(502, msg)

    return ChatResponse(session_id=session.id, reply=reply.strip())
